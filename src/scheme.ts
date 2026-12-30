import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';
import { ExactStellarScheme } from '@x402/stellar/exact/facilitator';

/** Event names that move or unlock value in Stellar token contracts (SEP-41 and the Stellar Asset Contract). */
const VALUE_EVENTS = new Set(['transfer', 'mint', 'burn', 'clawback', 'approve', 'set_admin', 'set_authorized']);

export interface ContractEvent { contract: string; name: string | null; topics: unknown[]; data: unknown }

/** The contract events of a simulation, decoded. Diagnostic-only events (function calls, logs) are skipped. */
export function contractEvents(events: xdr.DiagnosticEvent[]): ContractEvent[] {
  return events.flatMap(({ event }) => {
    if (event.type.name !== 'contract') return [];
    if (!event.contractId) throw new Error('contract event without a contract id');
    const { topics, data } = event.body.v0;
    const [first] = topics;
    return [{
      contract: Address.fromScAddress(xdr.ScAddress.scAddressTypeContract(event.contractId)).toString(),
      name: first?.type === 'scvSymbol' ? first.sym.toString() : null,
      topics: topics.map((t) => scValToNative(t)),
      data: scValToNative(data),
    }];
  });
}

/**
 * The one rule this facilitator changes. The stock facilitator refuses a payment when any contract emits any event
 * other than the token transfer, so a smart account whose policy logs its work (OpenZeppelin's spending_limit, for
 * one) can never pay. Here the payment must still make exactly one value event, the expected transfer, from the asset
 * itself; other contracts may emit their own events, as long as none of them moves or unlocks value.
 * Returns the reason to refuse, or undefined when the events are a payment of `amount` from `from` to `to`.
 */
export function checkEvents(events: ContractEvent[], from: string, to: string, amount: bigint, asset: string): string | undefined {
  const value = events.filter((e) => e.contract === asset || (e.name !== null && VALUE_EVENTS.has(e.name)));
  if (value.some((e) => e.contract !== asset)) return 'invalid_exact_stellar_payload_value_event_from_other_contract';
  if (value.length === 0) return 'invalid_exact_stellar_payload_no_transfer_events';
  if (value.length > 1) return 'invalid_exact_stellar_payload_multiple_asset_events';
  const [t] = value as [ContractEvent];
  if (t.name !== 'transfer' || t.topics.length < 3) return 'invalid_exact_stellar_payload_event_not_transfer';
  if (t.topics[1] !== from) return 'invalid_exact_stellar_payload_event_wrong_from';
  if (t.topics[2] !== to) return 'invalid_exact_stellar_payload_event_wrong_to';
  if (t.data !== amount) return 'invalid_exact_stellar_payload_event_wrong_amount';
  return undefined;
}

/** Room for the rent a smart account's payment can owe; the stock default is 50,000 stroops. */
export const DEFAULT_MAX_FEE_STROOPS = 1_000_000;

type Options = NonNullable<ConstructorParameters<typeof ExactStellarScheme>[1]>;

/**
 * The stock x402 `exact` facilitator for Stellar (@x402/stellar 2.35.0), with every check kept except the event rule
 * above, and a fee ceiling that leaves room for rent. Verification still simulates the signed payment, requires one
 * `transfer` call on the asset with the exact payee and amount, checks auth entries (payer signed, nothing pending, no
 * sub-invocations, near expiry, facilitator absent), and settlement still re-signs and submits it the stock way.
 */
export class PolicyAwareScheme extends ExactStellarScheme {
  constructor(signers: ConstructorParameters<typeof ExactStellarScheme>[0], options: Options = {}) {
    super(signers, { maxTransactionFeeStroops: DEFAULT_MAX_FEE_STROOPS, ...options });
  }
}
// shortcut: replaces a method that is private in the typings of @x402/stellar 2.35.0 (pinned, and a test fails if the
// stock facilitator stops calling it); upgrade by upstreaming a configurable event rule.
Object.defineProperty(PolicyAwareScheme.prototype, 'validateSimulationEvents', {
  value(events: xdr.DiagnosticEvent[], from: string, to: string, amount: bigint, asset: string) {
    let reason: string | undefined;
    try {
      reason = checkEvents(contractEvents(events), from, to, amount, asset);
    } catch {
      reason = 'unexpected_verify_error';
    }
    return reason ? { isValid: false, invalidReason: reason, payer: from } : undefined;
  },
});

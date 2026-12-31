import { Address, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { getRpcClient } from '@x402/stellar';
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

/**
 * How much of a payment the facilitator will spend on fees, which it sponsors. A smart account's payment owes rent for
 * its policy's state, so the stock 50,000-stroop ceiling refuses it; but an open ceiling lets a payer make the
 * facilitator spend more on fees than the payment is worth. All three bounds apply.
 */
export interface FeePolicy {
  /** Most fee (resource fee plus inclusion fee) one payment may cost, in stroops. */
  maxFeeStroops: number;
  /** When the payment is in XLM, the fee may be at most this share of the amount (0.5: half the payment). */
  xlmFeeShare: number;
  /** Most fee one payer may cost the facilitator per UTC day, in stroops, counted at settlement. */
  dailyPayerBudgetStroops: number;
}

/**
 * Defaults: a payment's fee stays under 0.02 XLM and half its value, and a payer under 0.1 XLM of fees a day. The
 * per-payment bound was 0.01 XLM until Dec 31, 2026, when a spending-limit wallet's ongoing payment on testnet began to
 * simulate above it (docs/evidence/fee-drift-2026-12-31.log).
 */
export const DEFAULT_FEE_POLICY: FeePolicy = { maxFeeStroops: 200_000, xlmFeeShare: 0.5, dailyPayerBudgetStroops: 1_000_000 };

/** The native XLM Stellar Asset Contracts, whose amounts are stroops. */
const XLM_SAC = new Set(['CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA']);

/** Why a payment's fee is refused under `policy`, or undefined. `spentToday` is what this payer already cost today. */
export function feeRefusal(fee: number, asset: string, amount: bigint, spentToday: number, policy: FeePolicy): string | undefined {
  if (fee > policy.maxFeeStroops) return 'invalid_exact_stellar_payload_fee_exceeds_maximum';
  if (XLM_SAC.has(asset) && fee > Number(amount) * policy.xlmFeeShare) return 'policypass_fee_exceeds_payment_share';
  if (spentToday + fee > policy.dailyPayerBudgetStroops) return 'policypass_payer_daily_fee_budget_exceeded';
  return undefined;
}

/** One line saying why a settlement failed: the facilitator's reason, then what the network said (status, result code). */
export function settleFailure(s: { errorReason?: string; errorMessage?: string }) {
  const reason = s.errorReason ?? 'settlement failed (no reason given)';
  return s.errorMessage && s.errorMessage !== reason ? `${reason}: ${s.errorMessage}` : reason;
}

/** What became of a submitted transaction, from `getTransaction`. */
export function onChainResult(t: rpc.Api.GetTransactionResponse) {
  if (t.status === 'NOT_FOUND') return 'not on chain after polling (dropped or timed out)';
  if (t.status === 'FAILED') return `failed on chain (${t.resultXdr.result.type})`;
  return 'succeeded on chain';
}

type Options = NonNullable<ConstructorParameters<typeof ExactStellarScheme>[1]>;
type Verified = { response: { isValid: boolean; invalidReason?: string; invalidMessage?: string; payer?: string }; simResponse?: { minResourceFee: string } };
type Payload = Parameters<ExactStellarScheme['verify']>[0];
type Requirements = Parameters<ExactStellarScheme['verify']>[1];
const stockVerify = (ExactStellarScheme.prototype as unknown as { _verify: (p: Payload, r: Requirements) => Promise<Verified> })._verify;
const utcDay = () => new Date().toISOString().slice(0, 10);

/**
 * The stock x402 `exact` facilitator for Stellar (@x402/stellar 2.35.0), with every check kept except the event rule
 * above, and the stock fee ceiling replaced by the fee policy. Verification still simulates the signed payment,
 * requires one `transfer` call on the asset with the exact payee and amount, checks auth entries (payer signed,
 * nothing pending, no sub-invocations, near expiry, facilitator absent), and settlement still re-verifies, re-signs
 * and submits it the stock way.
 */
export class PolicyAwareScheme extends ExactStellarScheme {
  readonly feePolicy: FeePolicy;
  private readonly inclusionFee: number;
  // shortcut: in-memory, per process, and counted after settlement, so concurrent payments from one payer can each pass
  // the check before either is counted; move to a shared store with reservations before running more than one instance.
  private readonly spent = new Map<string, number>();

  constructor(signers: ConstructorParameters<typeof ExactStellarScheme>[0], options: Options & { feePolicy?: Partial<FeePolicy> } = {}) {
    const feePolicy = { ...DEFAULT_FEE_POLICY, ...options.feePolicy };
    super(signers, { ...options, maxTransactionFeeStroops: feePolicy.maxFeeStroops });
    this.feePolicy = feePolicy;
    this.inclusionFee = options.inclusionFeeStroops ?? 100;
  }

  /** Fees this payer has cost the facilitator today, in stroops. */
  feeSpentToday(payer: string) { return this.spent.get(`${utcDay()} ${payer}`) ?? 0; }

  /** The stock verification, then the fee policy on the simulated fee. Both verify and settle run through it. */
  async verifyWithFee(payload: Payload, requirements: Requirements): Promise<Verified & { fee?: number }> {
    const result = await stockVerify.call(this, payload, requirements);
    if (!result.response.isValid || !result.simResponse) return result;
    const fee = Number(result.simResponse.minResourceFee) + this.inclusionFee;
    const payer = result.response.payer;
    // Every payer has its own daily budget, so a payment without one can't be counted: refuse it.
    if (!payer) return { response: { isValid: false, invalidReason: 'policypass_missing_payer' } };
    const reason = feeRefusal(fee, requirements.asset, BigInt(requirements.amount), this.feeSpentToday(payer), this.feePolicy);
    if (reason) return { response: { isValid: false, invalidReason: reason, invalidMessage: `fee ${fee} stroops`, payer } };
    return { ...result, fee };
  }

  override async settle(payload: Payload, requirements: Requirements) {
    const fee = (await this.verifyWithFee(payload, requirements)).fee; // shortcut: simulates once more than the stock path
    const settled = await super.settle(payload, requirements);
    if (settled.success && settled.payer && fee) {
      const key = `${utcDay()} ${settled.payer}`;
      this.spent.set(key, (this.spent.get(key) ?? 0) + fee);
    }
    // The stock path says only "transaction failed" once a submitted transaction doesn't succeed in time; say what
    // the network did with it.
    if (!settled.success && settled.errorReason === 'settle_exact_stellar_transaction_failed' && settled.transaction && !settled.errorMessage) {
      const t = await getRpcClient(requirements.network, this.rpcConfig).getTransaction(settled.transaction).catch(() => null);
      settled.errorMessage = `transaction ${settled.transaction} ${t ? onChainResult(t) : 'status unknown (getTransaction failed)'}`;
    }
    if (!settled.success) console.log(`facilitator: settlement failed: ${settleFailure(settled)}`);
    return settled;
  }
}

// shortcut: these replace methods that are private in the typings of @x402/stellar 2.35.0 (pinned, and a test fails
// if the stock facilitator stops calling them); upgrade by upstreaming a configurable event rule and fee policy.
Object.defineProperty(PolicyAwareScheme.prototype, '_verify', {
  value(this: PolicyAwareScheme, payload: Payload, requirements: Requirements) { return this.verifyWithFee(payload, requirements); },
});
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

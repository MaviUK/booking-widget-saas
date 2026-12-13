import {
  parseLookup, propertyKey, ukPostcode, classifyCustomerMatch
} from './customer-match.mjs';
import { previewExistingJobs } from './squeegee-jobs.mjs';

/**
 * Squeegee CustomerPage contract (API v3):
 * GET /api/v3/public/customers?page=N&pagedRequestId=UUID
 * {success:true, data:{customers:[], page, pageSize, hasMore, pagedRequestId}}
 * This is READ-ONLY. Customer details are filtered in memory; no PII is
 * returned to the browser, written to Supabase, or logged.
 */
const CUSTOMER_URL = 'https://api02.sqgee.com/api/v3/public/customers';

export class CustomerLookupError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'CustomerLookupError';
    this.code = code;
  }
}
function safeResult(reason, pagesScanned) {
  return { status: 'needs_review', reason, pagesScanned };
}
function normalEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}
function normalPhone(value) {
  let p = typeof value === 'string' ? value.trim().replace(/[^\d+]/g, '') : '';
  if (p.startsWith('+44')) p = '0' + p.slice(3);
  else if (p.startsWith('0044')) p = '0' + p.slice(4);
  return p.replace(/\D/g, '');
}
function addressText(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return value.addressDescription || value.text || '';
  return '';
}
function candidate(row, lookup, postcode) {
  const address = addressText(row?.address);
  const email = normalEmail(lookup.email);
  const phone = normalPhone(lookup.phone);
  const atPostcode = ukPostcode(address) === postcode;
  const sameContact = Boolean(
    (email && normalEmail(row.email) === email) ||
    (phone && [row.phoneNumber, row.phoneNumberOther].some(p => normalPhone(p) === phone))
  );
  return { atPostcode, sameContact };
}

export async function previewCustomerMatch(apiKey, rawInput, request = fetch, options = {}) {
  const lookup = parseLookup(rawInput);
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new CustomerLookupError('No Squeegee key is stored.', 'NO_KEY');
  }
  const maxPages = Math.min(Math.max(1, Number(options.maxPages) || 45), 45);
  const deadline = Date.now() + (Number(options.maxDurationMs) || 33000);
  const postcode = ukPostcode(lookup.postcode);
  const candidates = [];
  let paginationId = null;
  let reviewedPages = 0;
  let malformedRecords = 0;
  for (let page = 1; page <= maxPages; page++) {
    const timeLeft = deadline - Date.now();
    if (timeLeft < 800) return safeResult('scan_time_limit', reviewedPages);
    const url = new URL(CUSTOMER_URL);
    url.searchParams.set('page', String(page));
    if (paginationId) url.searchParams.set('pagedRequestId', paginationId);
    let response;
    const signal=AbortSignal.timeout(Math.min(7500,timeLeft));
    try {
      response = await request(url.toString(), {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + apiKey.trim(), Accept: 'application/json' },
        redirect: 'error', cache: 'no-store',
        signal
      });
    } catch {
      return safeResult(signal.aborted?(Date.now()>=deadline-50?'scan_time_limit':'squeegee_page_timeout'):'squeegee_temporarily_unavailable', reviewedPages);
    }
    if (response.status === 403) {
      throw new CustomerLookupError('The key cannot list Squeegee customers. Enable List customers.', 'FORBIDDEN');
    }
    if (response.status === 401) {
      throw new CustomerLookupError('Squeegee rejected the saved API key.', 'UNAUTHORIZED');
    }
    if (response.status === 429) return safeResult('squeegee_rate_limited', reviewedPages);
    if (!response.ok) return safeResult('squeegee_unavailable', reviewedPages);
    let json;
    try { json = await response.json(); } catch { return safeResult('unexpected_response', reviewedPages); }
    const data = json?.data;
    if (json?.success !== true || !data || !Array.isArray(data.customers) ||
        data.customers.length > 500 || typeof data.hasMore !== 'boolean' ||
        (data.page !== undefined && data.page !== page)) {
      return safeResult('unexpected_page_shape', reviewedPages);
    }
    if (data.hasMore && data.customers.length === 0) {
      return safeResult('unexpected_empty_page', reviewedPages);
    }
    for (const row of data.customers) {
      if (!row || typeof row !== 'object') {
        malformedRecords++;
        continue;
      }
      const { atPostcode, sameContact } = candidate(row, lookup, postcode);
      // Unrelated legacy records without postcode are common in Squeegee.
      // They must NOT veto a complete, unique property-and-name match.
      // Missing addresses on records sharing the contact stay candidates
      // and are classified as a conflict by classifyCustomerMatch().
      if (atPostcode || sameContact) {
        // Retain only potentially matching customers, never the entire
        // customer's record or their jobs, balances or other sensitive data.
        candidates.push({
          _id: row._id, name: row.name, address: row.address,
          status: row.status, email: row.email,
          phoneNumber: row.phoneNumber, phoneNumberOther: row.phoneNumberOther
        });
        if (candidates.length > 300) return safeResult('too_many_candidates', page);
      }
    }
    reviewedPages = page;
    if (!data.hasMore) {
      const result = classifyCustomerMatch(lookup, candidates);
      // An entirely malformed page entry can conceal a duplicate customer.
      // Do not classify new-customer cases as safe when pages contain
      // non-object rows; a unique existing-property match can still be
      // reported only if the page data itself is otherwise well-formed.
      if (malformedRecords > 0) {
        return safeResult('malformed_customer_records', reviewedPages);
      }
      const reply = { ...result, pagesScanned: reviewedPages };
      // Private server-only callback for the production adapter; never serialize the row.
      if (result.status === 'matched' && typeof options.onMatchedRecord === 'function') {
        const matching = candidates.filter(row=>propertyKey(row.address,null)===propertyKey(lookup.addressLine,lookup.postcode));
        if (matching.length===1) await options.onMatchedRecord(matching[0]);
      }
      // Only after a complete, unambiguous customer scan can we read the
      // single matching customer's job list. The ID is never returned.
      if (result.status === 'matched' && options.mappedServiceId) {
        const targetKey = propertyKey(lookup.addressLine, lookup.postcode);
        const existing = candidates.filter(row => propertyKey(row.address, null) === targetKey);
        if (existing.length === 1 && typeof existing[0]._id === 'string') {
          reply.jobCheck = await previewExistingJobs(
            apiKey, existing[0]._id, lookup, options.mappedServiceId, request
          );
          // A private, server-supplied hook can receive the verified record ID.
          // This is never returned to the browser, the database or public APIs.
          if (reply.jobCheck.status === 'no_exact_duplicate' &&
              typeof options.onConfirmedCustomer === 'function') {
            await options.onConfirmedCustomer(existing[0]._id);
          }
        } else {
          reply.jobCheck = { status: 'unknown', reason: 'ambiguous_matched_customer' };
        }
      }
      return reply;
    }
    const id = String(data.pagedRequestId || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return safeResult('missing_pagination_token', reviewedPages);
    if (paginationId && id !== paginationId) return safeResult('pagination_token_changed', reviewedPages);
    paginationId = id;
  }
  // A first-page or partial scan must never be interpreted as "new customer".
  return safeResult('scan_page_limit', reviewedPages);
}

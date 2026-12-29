/**
 * EMVCo / Sri Lanka LankaQR dynamic payload builder with CRC-16/CCITT-FALSE checksum.
 * Ref: EMVCo Merchant-Presented QR Code Specification v1.1 & LankaPay LankaQR profile.
 */

export interface LankaQrOptions {
  merchantId: string;
  merchantName: string;
  merchantCity: string;
  bankCode?: string;
  amountCents: number;
  reference: string;
  mcc?: string;
  currencyNumeric?: string; // '144' = LKR
}

function tlv(id: string, value: string): string {
  const clean = value;
  const len = String(clean.length).padStart(2, '0');
  return `${id}${len}${clean}`;
}

/** Standard CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, no reflection, xorOut 0x0000) */
export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function hasMerchant(merchantId?: string, bankCode?: string) {
  return !!merchantId && !!bankCode && merchantId !== '10498271001' &&
    /^[A-Za-z0-9-]{1,26}$/.test(merchantId) && /^[A-Za-z0-9]{1,8}$/.test(bankCode);
}

export function buildLankaQrPayload(opts: LankaQrOptions): string {
  if (!hasMerchant(opts.merchantId, opts.bankCode)) throw new Error('Configure LankaQR in Settings first.');
  const bankCode = opts.bankCode!;
  const merchantId = opts.merchantId;
  const merchantName = (opts.merchantName || 'Lanka Retail Store').trim().slice(0, 25);
  const merchantCity = (opts.merchantCity || 'Colombo').trim().slice(0, 15);
  const mcc = (opts.mcc || '5661').replace(/\D/g, '').padStart(4, '0').slice(0, 4);
  const currency = opts.currencyNumeric || '144'; // ISO 4217 LKR
  const amountText = Math.max(0, Math.round(opts.amountCents) / 100).toFixed(2);
  const ref = opts.reference.trim().slice(0, 25) || 'POS-TXN';

  // Tag 26: Merchant Account Information (LankaPay GUID + bank + merchant ID)
  const merchantAccount =
    tlv('00', 'lk.lankapay.qr') +
    tlv('01', `${bankCode}${merchantId}`);

  // Tag 62: Additional Data Field Template (Reference label)
  const additionalData = tlv('05', ref);

  const body =
    tlv('00', '01') + // Payload Format Indicator
    tlv('01', opts.amountCents > 0 ? '12' : '11') + // 12 = Dynamic, 11 = Static
    tlv('26', merchantAccount) +
    tlv('52', mcc) +
    tlv('53', currency) +
    (opts.amountCents > 0 ? tlv('54', amountText) : '') +
    tlv('58', 'LK') +
    tlv('59', merchantName) +
    tlv('60', merchantCity) +
    tlv('62', additionalData) +
    '6304';

  return `${body}${crc16CcittFalse(body)}`;
}

import type {StoreBranch,StoreSettings} from '../types/pos';
import {CURRENCY_PRESETS,parsePaymentCents} from './posMath';

export function settingsFields(s:StoreSettings, branch:StoreBranch) {
  return {
    companyName:s.companyName,currencyCode:s.currencyCode,taxLabel:s.taxLabel,taxMode:s.taxMode,
    invoiceMode:s.invoiceMode ?? 'TAX_INVOICE',taxPct:(s.defaultTaxRateBps/100).toFixed(2),
    ssclEnabled:!!s.ssclEnabled,ssclPct:((s.ssclRateBps ?? 125)/100).toFixed(2),
    timezone:s.timezone,whatsappCode:s.whatsappCountryCode,
    loyaltyPtsPer100:String(Number(((s.loyaltyPointsPerUnit ?? 0.01)*100).toFixed(8))),
    loyaltyValUnits:((s.loyaltyPointValueCents ?? 100)/100).toFixed(2),
    scale:s.primarySizeScale,receiptWidth:s.receiptWidth,receiptFooter:s.receiptFooter,
    lankaQrMerchantName:s.lankaQrMerchantName ?? branch.name,lankaQrMerchantId:s.lankaQrMerchantId ?? '',
    lankaQrBankCode:s.lankaQrBankCode ?? '',lankaQrCity:s.lankaQrCity ?? branch.city ?? 'Colombo',
  };
}
export type SettingsFields=ReturnType<typeof settingsFields>;

// The same draft supplies the sample receipt and the explicit save. Never save a
// different currency just because a legacy currency is missing from the picker.
export function settingsPatch(f:SettingsFields,branch:StoreBranch,regional:boolean,localOnly:boolean):Partial<StoreSettings> {
  const merchant={
    lankaQrMerchantName:f.lankaQrMerchantName.trim() || branch.name,
    lankaQrMerchantId:f.lankaQrMerchantId.trim(),lankaQrBankCode:f.lankaQrBankCode.trim(),
    lankaQrCity:f.lankaQrCity.trim() || branch.city || 'Colombo',
  };
  if(localOnly) return merchant;
  const rate=parsePaymentCents(f.taxPct), levy=parsePaymentCents(f.ssclPct);
  if(![rate,levy].every(n=>Number.isSafeInteger(n) && n>=0 && n<=10000))
    throw Error('Enter tax rates from 0 to 100 with up to two decimal places.');
  const preset=CURRENCY_PRESETS.find(c=>c.code===f.currencyCode);
  if(!preset) throw Error('Check the currency before continuing.');
  const earn=parsePaymentCents(f.loyaltyPtsPer100), value=parsePaymentCents(f.loyaltyValUnits);
  if(!Number.isSafeInteger(earn) || !Number.isSafeInteger(value) || value<1)
    throw Error('Enter zero or more points and a positive point value, with up to two decimals.');
  const timezone=f.timezone.trim() || 'Asia/Colombo';
  try { new Intl.DateTimeFormat('en',{timeZone:timezone}); }
  catch { throw Error('Choose a valid time zone such as Asia/Colombo.'); }
  return {
    ...(regional && {countryCode:'LK'}),companyName:f.companyName.trim() || 'RS Nextward',
    currencyCode:preset.code,currencySymbol:preset.symbol,taxLabel:f.taxLabel.trim() || 'VAT',
    taxMode:f.taxMode,invoiceMode:f.invoiceMode,defaultTaxRateBps:rate,ssclEnabled:f.ssclEnabled,
    ssclRateBps:levy,timezone,whatsappCountryCode:f.whatsappCode.replace(/\D/g,'') || '94',
    loyaltyPointsPerUnit:earn/10000,loyaltyPointValueCents:value,primarySizeScale:f.scale,
    receiptWidth:f.receiptWidth,receiptFooter:f.receiptFooter.trim(),...merchant,
  };
}

export function branchDraft(branch:StoreBranch) {
  const name=branch.name.trim();
  const code=(branch.code.trim() || name.slice(0,3)).toUpperCase().replace(/[^A-Z0-9]/g,'');
  const prefix=(branch.receiptPrefix ?? '').trim() || code+'-';
  return {...branch,name,code,receiptFooter:(branch.receiptFooter ?? '').trim(),address:(branch.address ?? '').trim(),
    phone:(branch.phone ?? '').trim(),receiptPrefix:prefix.endsWith('-')?prefix:prefix+'-'};
}

export interface CountryCodeOption {
  code: string;
  label: string;
}

export const SUPPORTED_COUNTRY_CODES: CountryCodeOption[] = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+61', label: 'Australia (+61)' },
];

/**
 * Normalizes a mobile/phone number into a canonical E.164-like string so
 * "9410460640", "094104 60640", "+91 94104-60640", and "+919410460640"
 * all normalize to "+919410460640" when defaultCountryCode is "+91".
 */
export function normalizePhoneNumber(
  rawInput: string,
  defaultCountryCode = '+91'
): string {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) return '';

  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';

  const defaultCcDigits = defaultCountryCode.replace(/\D/g, '') || '91';

  // Handle international 00 prefix (e.g. 00919410460640)
  if (!hasPlus && digits.startsWith('00') && digits.length > 10) {
    digits = digits.slice(2);
    return `+${digits}`;
  }

  if (hasPlus) {
    // Handle "+9109410460640" -> strip trunk 0 right after +91
    if (digits.startsWith(`${defaultCcDigits}0`) && digits.length === defaultCcDigits.length + 11) {
      digits = `${defaultCcDigits}${digits.slice(defaultCcDigits.length + 1)}`;
    }
    return `+${digits}`;
  }

  // Local 11-digit with leading 0 (e.g. 09410460640)
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+${defaultCcDigits}${digits.slice(1)}`;
  }

  // Standard 10-digit local Indian mobile number (e.g. 9410460640)
  if (digits.length === 10) {
    return `+${defaultCcDigits}${digits}`;
  }

  // Already includes country code without plus (e.g. 919410460640)
  if (digits.startsWith(defaultCcDigits) && digits.length === defaultCcDigits.length + 10) {
    return `+${digits}`;
  }

  // Any other international digits string
  return `+${digits}`;
}

/**
 * Combines a selected country code (e.g. "+91") and user-entered phone string
 * cleanly without duplicating the country code if the user already pasted "+91...".
 */
export function combineCountryCodeAndPhone(
  countryCode: string,
  phone: string
): string {
  const trimmedPhone = String(phone ?? '').trim();
  if (!trimmedPhone) return '';
  if (trimmedPhone.startsWith('+')) {
    return normalizePhoneNumber(trimmedPhone, countryCode || '+91');
  }
  const cc = countryCode && countryCode.startsWith('+') ? countryCode : '+91';
  const ccDigits = cc.replace(/\D/g, '');
  let digits = trimmedPhone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }
  if (digits.startsWith(ccDigits) && digits.length === ccDigits.length + 10) {
    return `+${digits}`;
  }
  return `+${ccDigits}${digits}`;
}

/**
 * Validates that a normalized phone number contains a realistic digit count (10–15 digits).
 */
export function isValidPhoneNumber(rawInput: string, defaultCountryCode = '+91'): boolean {
  const normalized = normalizePhoneNumber(rawInput, defaultCountryCode);
  if (!normalized) return false;
  const digits = normalized.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

/**
 * Checks whether two phone strings refer to the same user mobile number.
 */
export function phonesMatch(a: string, b: string, defaultCountryCode = '+91'): boolean {
  const na = normalizePhoneNumber(a, defaultCountryCode);
  const nb = normalizePhoneNumber(b, defaultCountryCode);
  if (!na || !nb) return false;
  return na === nb;
}

/**
 * Splits a stored phone number into { countryCode, nationalNumber } for Edit User forms.
 */
export function splitPhoneNumber(
  storedPhone: string,
  fallbackCountryCode = '+91'
): { countryCode: string; nationalNumber: string } {
  const normalized = normalizePhoneNumber(storedPhone, fallbackCountryCode);
  if (!normalized) {
    return { countryCode: fallbackCountryCode, nationalNumber: '' };
  }
  const sortedCodes = [...SUPPORTED_COUNTRY_CODES].sort((a, b) => b.code.length - a.code.length);
  for (const opt of sortedCodes) {
    if (normalized.startsWith(opt.code) && normalized.length > opt.code.length + 5) {
      return {
        countryCode: opt.code,
        nationalNumber: normalized.slice(opt.code.length),
      };
    }
  }
  return {
    countryCode: fallbackCountryCode,
    nationalNumber: normalized.replace(/^\+/, ''),
  };
}

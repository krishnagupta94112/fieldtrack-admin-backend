import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combineCountryCodeAndPhone,
  isValidPhoneNumber,
  normalizePhoneNumber,
  phonesMatch,
  splitPhoneNumber,
} from './phone';

test('normalizePhoneNumber treats 10-digit, +91, 91, 0-prefixed, and spaced numbers identically', () => {
  assert.equal(normalizePhoneNumber('9410460640'), '+919410460640');
  assert.equal(normalizePhoneNumber('+919410460640'), '+919410460640');
  assert.equal(normalizePhoneNumber('+91 94104-60640'), '+919410460640');
  assert.equal(normalizePhoneNumber('91 94104 60640'), '+919410460640');
  assert.equal(normalizePhoneNumber('09410460640'), '+919410460640');
  assert.equal(normalizePhoneNumber('00919410460640'), '+919410460640');
});

test('phonesMatch matches 9410460640 and +919410460640 and rejects different numbers', () => {
  assert.equal(phonesMatch('9410460640', '+919410460640'), true);
  assert.equal(phonesMatch('+91 94104 60640', '94104-60640'), true);
  assert.equal(phonesMatch('9410460640', '+919410460641'), false);
  assert.equal(phonesMatch('', '+919410460640'), false);
});

test('combineCountryCodeAndPhone avoids duplicating country code', () => {
  assert.equal(combineCountryCodeAndPhone('+91', '9410460640'), '+919410460640');
  assert.equal(combineCountryCodeAndPhone('+91', '+91 9410460640'), '+919410460640');
  assert.equal(combineCountryCodeAndPhone('+91', '919410460640'), '+919410460640');
  assert.equal(combineCountryCodeAndPhone('+1', '415 555 2671'), '+14155552671');
});

test('isValidPhoneNumber enforces digit bounds', () => {
  assert.equal(isValidPhoneNumber('9410460640'), true);
  assert.equal(isValidPhoneNumber('+919410460640'), true);
  assert.equal(isValidPhoneNumber('12345'), false);
  assert.equal(isValidPhoneNumber(''), false);
});

test('splitPhoneNumber extracts countryCode and nationalNumber cleanly', () => {
  assert.deepEqual(splitPhoneNumber('+919410460640'), {
    countryCode: '+91',
    nationalNumber: '9410460640',
  });
  assert.deepEqual(splitPhoneNumber('+447911123456'), {
    countryCode: '+44',
    nationalNumber: '7911123456',
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyVoiceGender,
  pickVerifiedNaturalVoice,
  prepareNaturalRadioSpeechText,
  type MinimalSpeechVoice,
} from './naturalVoiceSpeech';

const SAMPLE_BROWSER_VOICES: MinimalSpeechVoice[] = [
  { name: 'Microsoft Ryan Online (Natural) - English (United Kingdom)', lang: 'en-GB', localService: false },
  { name: 'Microsoft Sonia Online (Natural) - English (United Kingdom)', lang: 'en-GB', localService: false },
  { name: 'Microsoft Guy Online (Natural) - English (United States)', lang: 'en-US', localService: false },
  { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', localService: false },
  { name: 'Microsoft William Online (Natural) - English (Australia)', lang: 'en-AU', localService: false },
  { name: 'Microsoft Luke Online (Natural) - English (South Africa)', lang: 'en-ZA', localService: false },
  { name: 'Google UK English Male', lang: 'en-GB', localService: false },
  { name: 'Google UK English Female', lang: 'en-GB', localService: false },
  { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
  { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true },
  { name: 'Zarvox', lang: 'en-US', localService: true },
];

test('classifyVoiceGender strictly separates male, female, and robotic/unknown voices', () => {
  assert.equal(classifyVoiceGender('Microsoft Ryan Online (Natural) - English (United Kingdom)'), 'male');
  assert.equal(classifyVoiceGender('Google UK English Male'), 'male');
  assert.equal(classifyVoiceGender('Daniel'), 'male');
  assert.equal(classifyVoiceGender('Microsoft Aria Online (Natural) - English (United States)'), 'female');
  assert.equal(classifyVoiceGender('Google UK English Female'), 'female');
  assert.equal(classifyVoiceGender('Samantha'), 'female');
  assert.equal(classifyVoiceGender('Zarvox'), 'unknown');
  assert.equal(classifyVoiceGender('eSpeak English'), 'unknown');
});

test('pickVerifiedNaturalVoice matches exact gender, accent, and prioritizes natural neural voices', () => {
  const ukMale = pickVerifiedNaturalVoice(SAMPLE_BROWSER_VOICES, 'male', 'en-GB', 'g4otb');
  assert.ok(ukMale);
  assert.equal(classifyVoiceGender(ukMale.name), 'male');
  assert.equal(ukMale.lang, 'en-GB');

  const auMale = pickVerifiedNaturalVoice(SAMPLE_BROWSER_VOICES, 'male', 'en-AU', 'vk2lnr');
  assert.ok(auMale);
  assert.equal(auMale.name, 'Microsoft William Online (Natural) - English (Australia)');

  const zaMale = pickVerifiedNaturalVoice(SAMPLE_BROWSER_VOICES, 'male', 'en-ZA', 'zs6pvd');
  assert.ok(zaMale);
  assert.equal(zaMale.name, 'Microsoft Luke Online (Natural) - English (South Africa)');

  const usFemale = pickVerifiedNaturalVoice(SAMPLE_BROWSER_VOICES, 'female', 'en-US', 'k6slw');
  assert.ok(usFemale);
  assert.equal(classifyVoiceGender(usFemale.name), 'female');
  assert.equal(usFemale.name, 'Microsoft Aria Online (Natural) - English (United States)');

  const ukFemale = pickVerifiedNaturalVoice(SAMPLE_BROWSER_VOICES, 'female', 'en-GB', 'dl8hmk');
  assert.ok(ukFemale);
  assert.equal(classifyVoiceGender(ukFemale.name), 'female');
  assert.equal(ukFemale.lang, 'en-GB');
});

test('pickVerifiedNaturalVoice returns null when no verified matching-gender voice is available', () => {
  const onlyFemale: MinimalSpeechVoice[] = [
    { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', localService: false },
  ];
  assert.equal(pickVerifiedNaturalVoice(onlyFemale, 'male', 'en-US', 'ea5mcr'), null);
});

test('pickVerifiedNaturalVoice rejects legacy robotic desktop SAPI voices (David/Zira)', () => {
  const onlyLegacyRobotic: MinimalSpeechVoice[] = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true },
    { name: 'Microsoft Mark - English (United States)', lang: 'en-US', localService: true },
  ];
  assert.equal(pickVerifiedNaturalVoice(onlyLegacyRobotic, 'male', 'en-US', 'ea5mcr'), null);
  assert.equal(pickVerifiedNaturalVoice(onlyLegacyRobotic, 'female', 'en-US', 'k6slw'), null);
});

test('prepareNaturalRadioSpeechText formats amateur callsigns, grids, and signal reports clearly', () => {
  const out = prepareNaturalRadioSpeechText('CQ DX! This is EA5MCR in grid IM99, you are 59, LoTW QSL, 73!');
  assert.ok(out.includes('C Q D X'));
  assert.ok(out.includes('E A 5 M C R'));
  assert.ok(out.includes('I M 9 9'));
  assert.ok(out.includes('five nine'));
  assert.ok(out.includes('Logbook of the World'));
  assert.ok(out.includes('Q S L'));
  assert.ok(out.includes('seventy three'));
});

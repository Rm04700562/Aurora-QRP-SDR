import { BandId, QthLocation, SstvModeId } from '../types/radio';
import { getBandSpec, maidenheadFromLatLon } from './physics';

// ---------------------------------------------------------------------------
// 1. Country HR Division Prefixes & Call Sign Helpers (e.g. 26HR123 for UK)
// ---------------------------------------------------------------------------

export interface HrCountrySpec {
  code: string;
  name: string;
  division: string;
  cqZone: number;
  ituZone: number;
  defaultQth: QthLocation;
}

export const HR_COUNTRY_LIST: HrCountrySpec[] = [
  { code: 'GB', name: 'United Kingdom', division: '26', cqZone: 14, ituZone: 27, defaultQth: { lat: 51.5072, lon: -0.1276, grid: 'IO91' } },
  { code: 'ZA', name: 'South Africa', division: '44', cqZone: 38, ituZone: 57, defaultQth: { lat: -33.9249, lon: 18.4241, grid: 'JF96' } },
  { code: 'US', name: 'United States', division: '2', cqZone: 5, ituZone: 8, defaultQth: { lat: 40.7128, lon: -73.98, grid: 'FN30' } },
  { code: 'CA', name: 'Canada', division: '9', cqZone: 5, ituZone: 9, defaultQth: { lat: 45.4215, lon: -75.6972, grid: 'FN25' } },
  { code: 'DE', name: 'Germany', division: '13', cqZone: 14, ituZone: 28, defaultQth: { lat: 50.1109, lon: 8.6821, grid: 'JO40' } },
  { code: 'FR', name: 'France', division: '14', cqZone: 14, ituZone: 27, defaultQth: { lat: 48.8566, lon: 2.3522, grid: 'JN18' } },
  { code: 'IT', name: 'Italy', division: '1', cqZone: 15, ituZone: 28, defaultQth: { lat: 41.9028, lon: 12.4964, grid: 'JN61' } },
  { code: 'ES', name: 'Spain', division: '30', cqZone: 14, ituZone: 37, defaultQth: { lat: 40.4168, lon: -3.7038, grid: 'IN80' } },
  { code: 'PT', name: 'Portugal', division: '31', cqZone: 14, ituZone: 37, defaultQth: { lat: 38.7223, lon: -9.1393, grid: 'IM58' } },
  { code: 'NL', name: 'Netherlands', division: '19', cqZone: 14, ituZone: 27, defaultQth: { lat: 52.3676, lon: 4.9041, grid: 'JO22' } },
  { code: 'BE', name: 'Belgium', division: '16', cqZone: 14, ituZone: 27, defaultQth: { lat: 50.8503, lon: 4.3517, grid: 'JO20' } },
  { code: 'IE', name: 'Ireland', division: '29', cqZone: 14, ituZone: 27, defaultQth: { lat: 53.3498, lon: -6.2603, grid: 'IO63' } },
  { code: 'SE', name: 'Sweden', division: '21', cqZone: 14, ituZone: 18, defaultQth: { lat: 59.3293, lon: 18.0686, grid: 'JO99' } },
  { code: 'NO', name: 'Norway', division: '20', cqZone: 14, ituZone: 18, defaultQth: { lat: 59.9139, lon: 10.7522, grid: 'JO59' } },
  { code: 'FI', name: 'Finland', division: '56', cqZone: 15, ituZone: 18, defaultQth: { lat: 60.1699, lon: 24.9384, grid: 'KP20' } },
  { code: 'DK', name: 'Denmark', division: '47', cqZone: 14, ituZone: 18, defaultQth: { lat: 55.6761, lon: 12.5683, grid: 'JO65' } },
  { code: 'CH', name: 'Switzerland', division: '15', cqZone: 14, ituZone: 28, defaultQth: { lat: 47.3769, lon: 8.5417, grid: 'JN47' } },
  { code: 'AT', name: 'Austria', division: '35', cqZone: 15, ituZone: 28, defaultQth: { lat: 48.2082, lon: 16.3738, grid: 'JN88' } },
  { code: 'PL', name: 'Poland', division: '161', cqZone: 15, ituZone: 28, defaultQth: { lat: 52.2297, lon: 21.0122, grid: 'KO02' } },
  { code: 'CZ', name: 'Czechia', division: '329', cqZone: 15, ituZone: 28, defaultQth: { lat: 50.0755, lon: 14.4378, grid: 'JO70' } },
  { code: 'GR', name: 'Greece', division: '18', cqZone: 20, ituZone: 28, defaultQth: { lat: 37.9838, lon: 23.7275, grid: 'KM17' } },
  { code: 'RU', name: 'Russia', division: '50', cqZone: 16, ituZone: 29, defaultQth: { lat: 55.7558, lon: 37.6173, grid: 'KO85' } },
  { code: 'UA', name: 'Ukraine', division: '315', cqZone: 16, ituZone: 29, defaultQth: { lat: 50.4501, lon: 30.5234, grid: 'KO50' } },
  { code: 'JP', name: 'Japan', division: '25', cqZone: 25, ituZone: 45, defaultQth: { lat: 35.6762, lon: 139.6503, grid: 'PM95' } },
  { code: 'AU', name: 'Australia', division: '43', cqZone: 30, ituZone: 59, defaultQth: { lat: -33.8688, lon: 151.2093, grid: 'QF56' } },
  { code: 'NZ', name: 'New Zealand', division: '41', cqZone: 32, ituZone: 60, defaultQth: { lat: -36.8485, lon: 174.7633, grid: 'RF73' } },
  { code: 'BR', name: 'Brazil', division: '3', cqZone: 11, ituZone: 15, defaultQth: { lat: -23.5505, lon: -46.6333, grid: 'GG66' } },
  { code: 'AR', name: 'Argentina', division: '4', cqZone: 13, ituZone: 14, defaultQth: { lat: -34.6037, lon: -58.3816, grid: 'GF05' } },
  { code: 'CL', name: 'Chile', division: '32', cqZone: 12, ituZone: 14, defaultQth: { lat: -33.4489, lon: -70.6693, grid: 'FF46' } },
  { code: 'MX', name: 'Mexico', division: '10', cqZone: 6, ituZone: 10, defaultQth: { lat: 19.4326, lon: -99.1332, grid: 'EK09' } },
  { code: 'CN', name: 'China', division: '203', cqZone: 24, ituZone: 44, defaultQth: { lat: 39.9042, lon: 116.4074, grid: 'OM89' } },
  { code: 'TW', name: 'Taiwan', division: '155', cqZone: 24, ituZone: 44, defaultQth: { lat: 25.033, lon: 121.5654, grid: 'PL05' } },
  { code: 'KR', name: 'South Korea', division: '100', cqZone: 25, ituZone: 44, defaultQth: { lat: 37.5665, lon: 126.978, grid: 'PM37' } },
  { code: 'IN', name: 'India', division: '57', cqZone: 22, ituZone: 41, defaultQth: { lat: 28.6139, lon: 77.209, grid: 'ML88' } },
  { code: 'IL', name: 'Israel', division: '97', cqZone: 20, ituZone: 39, defaultQth: { lat: 32.0853, lon: 34.7818, grid: 'KM72' } },
  { code: 'NA', name: 'Namibia', division: '74', cqZone: 38, ituZone: 57, defaultQth: { lat: -22.5609, lon: 17.0658, grid: 'JG87' } },
  { code: 'BW', name: 'Botswana', division: '105', cqZone: 38, ituZone: 57, defaultQth: { lat: -24.6282, lon: 25.9231, grid: 'KG25' } },
  { code: 'ZW', name: 'Zimbabwe', division: '85', cqZone: 38, ituZone: 53, defaultQth: { lat: -17.8252, lon: 31.0335, grid: 'KH52' } },
  { code: 'KE', name: 'Kenya', division: '187', cqZone: 37, ituZone: 48, defaultQth: { lat: -1.2921, lon: 36.8219, grid: 'KI88' } },
  { code: 'NG', name: 'Nigeria', division: '89', cqZone: 35, ituZone: 46, defaultQth: { lat: 6.5244, lon: 3.3792, grid: 'JJ16' } },
  { code: 'EG', name: 'Egypt', division: '117', cqZone: 34, ituZone: 38, defaultQth: { lat: 30.0444, lon: 31.2357, grid: 'KM50' } },
  { code: 'MA', name: 'Morocco', division: '76', cqZone: 33, ituZone: 37, defaultQth: { lat: 33.5731, lon: -7.5898, grid: 'IM63' } },
];

export function getHrCountrySpec(countryCode: string): HrCountrySpec {
  const upper = countryCode.trim().toUpperCase();
  return HR_COUNTRY_LIST.find((c) => c.code === upper) ?? HR_COUNTRY_LIST[0];
}

export function formatHrCallsign(countryCode: string, unitNumber: number): string {
  const spec = getHrCountrySpec(countryCode);
  const num = Math.max(1, Math.min(9999, Math.floor(unitNumber)));
  const suffix = num < 1000 ? String(num).padStart(3, '0') : String(num);
  return `${spec.division}HR${suffix}`;
}

export function detectCountryFromTimeZone(tz: string): string {
  const lower = tz.toLowerCase();
  if (lower.includes('london') || lower.includes('belfast') || lower.includes('jersey')) return 'GB';
  if (lower.includes('johannesburg') || lower.includes('cape_town') || lower.includes('africa/maseru')) return 'ZA';
  if (lower.includes('windhoek')) return 'NA';
  if (lower.includes('gaborone')) return 'BW';
  if (lower.includes('harare')) return 'ZW';
  if (lower.includes('nairobi')) return 'KE';
  if (lower.includes('lagos')) return 'NG';
  if (lower.includes('cairo')) return 'EG';
  if (lower.includes('casablanca')) return 'MA';
  if (lower.includes('berlin') || lower.includes('busingen')) return 'DE';
  if (lower.includes('paris')) return 'FR';
  if (lower.includes('rome')) return 'IT';
  if (lower.includes('madrid')) return 'ES';
  if (lower.includes('lisbon')) return 'PT';
  if (lower.includes('amsterdam')) return 'NL';
  if (lower.includes('brussels')) return 'BE';
  if (lower.includes('dublin')) return 'IE';
  if (lower.includes('stockholm')) return 'SE';
  if (lower.includes('oslo')) return 'NO';
  if (lower.includes('helsinki')) return 'FI';
  if (lower.includes('copenhagen')) return 'DK';
  if (lower.includes('zurich')) return 'CH';
  if (lower.includes('vienna')) return 'AT';
  if (lower.includes('warsaw')) return 'PL';
  if (lower.includes('prague')) return 'CZ';
  if (lower.includes('athens')) return 'GR';
  if (lower.includes('moscow')) return 'RU';
  if (lower.includes('kyiv') || lower.includes('kiev')) return 'UA';
  if (lower.includes('tokyo')) return 'JP';
  if (lower.includes('sydney') || lower.includes('melbourne') || lower.includes('perth') || lower.includes('brisbane') || lower.includes('adelaide')) return 'AU';
  if (lower.includes('auckland')) return 'NZ';
  if (lower.includes('sao_paulo')) return 'BR';
  if (lower.includes('buenos_aires')) return 'AR';
  if (lower.includes('santiago')) return 'CL';
  if (lower.includes('mexico_city')) return 'MX';
  if (lower.includes('shanghai') || lower.includes('beijing')) return 'CN';
  if (lower.includes('taipei')) return 'TW';
  if (lower.includes('seoul')) return 'KR';
  if (lower.includes('kolkata') || lower.includes('calcutta')) return 'IN';
  if (lower.includes('jerusalem') || lower.includes('tel_aviv')) return 'IL';
  if (lower.includes('toronto') || lower.includes('vancouver') || lower.includes('halifax') || lower.includes('montreal') || lower.includes('winnipeg') || lower.includes('edmonton')) return 'CA';
  if (lower.includes('america/new_york') || lower.includes('chicago') || lower.includes('los_angeles') || lower.includes('denver') || lower.includes('phoenix') || lower.includes('detroit') || lower.includes('anchorage') || lower.includes('honolulu')) return 'US';
  return 'GB';
}

export function isValidHamCallsign(callsign: string): boolean {
  const cleaned = callsign.trim().toUpperCase();
  // Standard ITU amateur radio format: 1-2 prefix chars (incl digits), 1 digit, 1-4 suffix letters (+ optional /P, /M, /QRP)
  return /^[A-Z0-9]{1,3}[0-9][A-Z0-9]{1,4}(\/[A-Z0-9]{1,4})?$/.test(cleaned) && !/^\d+(HR|SWL)\d+$/.test(cleaned);
}

interface PrefixGridEntry {
  prefix: string;
  countryCode: string;
  countryName: string;
  grid: string;
  lat: number;
  lon: number;
  cqZone?: number;
  ituZone?: number;
  divisionPrefix?: string;
}

const US_DISTRICT_BLOCKS: Record<string, { grid: string; lat: number; lon: number; cqZone: number; ituZone: number }> = {
  '1': { grid: 'FN42', lat: 42.3601, lon: -71.0589, cqZone: 5, ituZone: 8 },
  '2': { grid: 'FN30', lat: 40.7128, lon: -73.98, cqZone: 5, ituZone: 8 },
  '3': { grid: 'FM19', lat: 39.2904, lon: -76.6122, cqZone: 5, ituZone: 8 },
  '4': { grid: 'EM73', lat: 33.749, lon: -84.388, cqZone: 5, ituZone: 8 },
  '5': { grid: 'EM12', lat: 32.7767, lon: -96.797, cqZone: 4, ituZone: 7 },
  '6': { grid: 'CM87', lat: 37.7749, lon: -122.4194, cqZone: 3, ituZone: 6 },
  '7': { grid: 'CN87', lat: 47.6062, lon: -122.3321, cqZone: 3, ituZone: 6 },
  '8': { grid: 'EN81', lat: 41.4993, lon: -81.6944, cqZone: 4, ituZone: 8 },
  '9': { grid: 'EN61', lat: 41.8781, lon: -87.6298, cqZone: 4, ituZone: 7 },
  '0': { grid: 'DM79', lat: 39.7392, lon: -104.9903, cqZone: 4, ituZone: 7 },
};

// Accurate ITU amateur call-area and country Maidenhead grid mapping (longest prefix match wins)
const CALLSIGN_PREFIX_ENTRIES: PrefixGridEntry[] = [
  // Exact notable club/beacon reference stations
  { prefix: 'W1AW', countryCode: 'US', countryName: 'United States', grid: 'FN31', lat: 41.7148, lon: -72.7272, cqZone: 5, ituZone: 8 },
  // South Africa (ZS/ZR/ZT/ZU call areas 1..6)
  ...(['ZS', 'ZR', 'ZT', 'ZU'] as const).flatMap((p) => [
    { prefix: `${p}1`, countryCode: 'ZA', countryName: 'South Africa', grid: 'JF96', lat: -33.9249, lon: 18.4241, cqZone: 38, ituZone: 57 },
    { prefix: `${p}2`, countryCode: 'ZA', countryName: 'South Africa', grid: 'KF26', lat: -33.9608, lon: 25.6022, cqZone: 38, ituZone: 57 },
    { prefix: `${p}3`, countryCode: 'ZA', countryName: 'South Africa', grid: 'KG21', lat: -28.7282, lon: 24.7499, cqZone: 38, ituZone: 57 },
    { prefix: `${p}4`, countryCode: 'ZA', countryName: 'South Africa', grid: 'KG30', lat: -29.0852, lon: 26.1596, cqZone: 38, ituZone: 57 },
    { prefix: `${p}5`, countryCode: 'ZA', countryName: 'South Africa', grid: 'KG50', lat: -29.8587, lon: 31.0218, cqZone: 38, ituZone: 57 },
    { prefix: `${p}6`, countryCode: 'ZA', countryName: 'South Africa', grid: 'KG43', lat: -26.2041, lon: 28.0473, cqZone: 38, ituZone: 57 },
    { prefix: p, countryCode: 'ZA', countryName: 'South Africa', grid: 'JF96', lat: -33.9249, lon: 18.4241, cqZone: 38, ituZone: 57 },
  ]),
  // Southern & East Africa
  { prefix: 'V5', countryCode: 'NA', countryName: 'Namibia', grid: 'JG87', lat: -22.5609, lon: 17.0658, cqZone: 38, ituZone: 57 },
  { prefix: 'A2', countryCode: 'BW', countryName: 'Botswana', grid: 'KG25', lat: -24.6282, lon: 25.9231, cqZone: 38, ituZone: 57 },
  { prefix: 'Z2', countryCode: 'ZW', countryName: 'Zimbabwe', grid: 'KH52', lat: -17.8252, lon: 31.0335, cqZone: 38, ituZone: 53 },
  { prefix: '5Z', countryCode: 'KE', countryName: 'Kenya', grid: 'KI88', lat: -1.2921, lon: 36.8219, cqZone: 37, ituZone: 48 },
  { prefix: '5N', countryCode: 'NG', countryName: 'Nigeria', grid: 'JJ16', lat: 6.5244, lon: 3.3792, cqZone: 35, ituZone: 46 },
  { prefix: 'SU', countryCode: 'EG', countryName: 'Egypt', grid: 'KM50', lat: 30.0444, lon: 31.2357, cqZone: 34, ituZone: 38 },
  { prefix: 'CN', countryCode: 'MA', countryName: 'Morocco', grid: 'IM63', lat: 33.5731, lon: -7.5898, cqZone: 33, ituZone: 37 },
  // United Kingdom & Crown Dependencies
  { prefix: 'GM', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO75', lat: 55.9533, lon: -4.2518, cqZone: 14, ituZone: 27, divisionPrefix: '108' },
  { prefix: 'MM', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO75', lat: 55.9533, lon: -4.2518, cqZone: 14, ituZone: 27, divisionPrefix: '108' },
  { prefix: '2M', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO75', lat: 55.9533, lon: -4.2518, cqZone: 14, ituZone: 27, divisionPrefix: '108' },
  { prefix: 'GW', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO81', lat: 51.4816, lon: -3.1791, cqZone: 14, ituZone: 27, divisionPrefix: '163' },
  { prefix: 'MW', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO81', lat: 51.4816, lon: -3.1791, cqZone: 14, ituZone: 27, divisionPrefix: '163' },
  { prefix: '2W', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO81', lat: 51.4816, lon: -3.1791, cqZone: 14, ituZone: 27, divisionPrefix: '163' },
  { prefix: 'GI', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO74', lat: 54.5973, lon: -5.9301, cqZone: 14, ituZone: 27, divisionPrefix: '68' },
  { prefix: 'MI', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO74', lat: 54.5973, lon: -5.9301, cqZone: 14, ituZone: 27, divisionPrefix: '68' },
  { prefix: '2I', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO74', lat: 54.5973, lon: -5.9301, cqZone: 14, ituZone: 27, divisionPrefix: '68' },
  { prefix: 'GD', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO74', lat: 54.15, lon: -4.48, cqZone: 14, ituZone: 27, divisionPrefix: '109' },
  { prefix: 'MD', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO74', lat: 54.15, lon: -4.48, cqZone: 14, ituZone: 27, divisionPrefix: '109' },
  { prefix: '2D', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO74', lat: 54.15, lon: -4.48, cqZone: 14, ituZone: 27, divisionPrefix: '109' },
  { prefix: 'GJ', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IN89', lat: 49.21, lon: -2.13, cqZone: 14, ituZone: 27, divisionPrefix: '104' },
  { prefix: 'MJ', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IN89', lat: 49.21, lon: -2.13, cqZone: 14, ituZone: 27, divisionPrefix: '104' },
  { prefix: 'GU', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IN89', lat: 49.45, lon: -2.54, cqZone: 14, ituZone: 27, divisionPrefix: '115' },
  { prefix: 'MU', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IN89', lat: 49.45, lon: -2.54, cqZone: 14, ituZone: 27, divisionPrefix: '115' },
  { prefix: '2E', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO91', lat: 51.5072, lon: -0.1276, cqZone: 14, ituZone: 27 },
  { prefix: 'G', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO91', lat: 51.5072, lon: -0.1276, cqZone: 14, ituZone: 27 },
  { prefix: 'M', countryCode: 'GB', countryName: 'United Kingdom', grid: 'IO91', lat: 51.5072, lon: -0.1276, cqZone: 14, ituZone: 27 },
  // Ireland
  { prefix: 'EI', countryCode: 'IE', countryName: 'Ireland', grid: 'IO63', lat: 53.3498, lon: -6.2603, cqZone: 14, ituZone: 27 },
  { prefix: 'EJ', countryCode: 'IE', countryName: 'Ireland', grid: 'IO63', lat: 53.3498, lon: -6.2603, cqZone: 14, ituZone: 27 },
  // United States call areas 0..9 + Hawaii / Alaska / Puerto Rico
  { prefix: 'KH6', countryCode: 'US', countryName: 'United States', grid: 'BL11', lat: 21.3069, lon: -157.8583, cqZone: 31, ituZone: 61, divisionPrefix: '17' },
  { prefix: 'NH6', countryCode: 'US', countryName: 'United States', grid: 'BL11', lat: 21.3069, lon: -157.8583, cqZone: 31, ituZone: 61, divisionPrefix: '17' },
  { prefix: 'WH6', countryCode: 'US', countryName: 'United States', grid: 'BL11', lat: 21.3069, lon: -157.8583, cqZone: 31, ituZone: 61, divisionPrefix: '17' },
  { prefix: 'AH6', countryCode: 'US', countryName: 'United States', grid: 'BL11', lat: 21.3069, lon: -157.8583, cqZone: 31, ituZone: 61, divisionPrefix: '17' },
  { prefix: 'KL7', countryCode: 'US', countryName: 'United States', grid: 'BP51', lat: 61.2181, lon: -149.9003, cqZone: 1, ituZone: 1, divisionPrefix: '33' },
  { prefix: 'NL7', countryCode: 'US', countryName: 'United States', grid: 'BP51', lat: 61.2181, lon: -149.9003, cqZone: 1, ituZone: 1, divisionPrefix: '33' },
  { prefix: 'WL7', countryCode: 'US', countryName: 'United States', grid: 'BP51', lat: 61.2181, lon: -149.9003, cqZone: 1, ituZone: 1, divisionPrefix: '33' },
  { prefix: 'AL7', countryCode: 'US', countryName: 'United States', grid: 'BP51', lat: 61.2181, lon: -149.9003, cqZone: 1, ituZone: 1, divisionPrefix: '33' },
  { prefix: 'KP4', countryCode: 'US', countryName: 'United States', grid: 'FK68', lat: 18.4655, lon: -66.1057, cqZone: 8, ituZone: 11, divisionPrefix: '11' },
  { prefix: 'NP4', countryCode: 'US', countryName: 'United States', grid: 'FK68', lat: 18.4655, lon: -66.1057, cqZone: 8, ituZone: 11, divisionPrefix: '11' },
  { prefix: 'WP4', countryCode: 'US', countryName: 'United States', grid: 'FK68', lat: 18.4655, lon: -66.1057, cqZone: 8, ituZone: 11, divisionPrefix: '11' },
  // Canada call areas
  ...(['VE', 'VA'] as const).flatMap((p) => [
    { prefix: `${p}1`, countryCode: 'CA', countryName: 'Canada', grid: 'FN84', lat: 44.6488, lon: -63.5752, cqZone: 5, ituZone: 9 },
    { prefix: `${p}2`, countryCode: 'CA', countryName: 'Canada', grid: 'FN35', lat: 45.5017, lon: -73.5673, cqZone: 5, ituZone: 9 },
    { prefix: `${p}3`, countryCode: 'CA', countryName: 'Canada', grid: 'FN03', lat: 43.6532, lon: -79.3832, cqZone: 4, ituZone: 4 },
    { prefix: `${p}4`, countryCode: 'CA', countryName: 'Canada', grid: 'EN19', lat: 49.8951, lon: -97.1384, cqZone: 4, ituZone: 3 },
    { prefix: `${p}5`, countryCode: 'CA', countryName: 'Canada', grid: 'DO70', lat: 50.4452, lon: -104.6189, cqZone: 4, ituZone: 3 },
    { prefix: `${p}6`, countryCode: 'CA', countryName: 'Canada', grid: 'DO21', lat: 51.0447, lon: -114.0719, cqZone: 4, ituZone: 2 },
    { prefix: `${p}7`, countryCode: 'CA', countryName: 'Canada', grid: 'CN89', lat: 49.2827, lon: -123.1207, cqZone: 3, ituZone: 2 },
    { prefix: `${p}8`, countryCode: 'CA', countryName: 'Canada', grid: 'DP22', lat: 62.454, lon: -114.3718, cqZone: 1, ituZone: 2 },
    { prefix: `${p}9`, countryCode: 'CA', countryName: 'Canada', grid: 'FN66', lat: 45.9636, lon: -66.6431, cqZone: 5, ituZone: 9 },
    { prefix: p, countryCode: 'CA', countryName: 'Canada', grid: 'FN25', lat: 45.4215, lon: -75.6972, cqZone: 5, ituZone: 9 },
  ]),
  { prefix: 'VO', countryCode: 'CA', countryName: 'Canada', grid: 'GN37', lat: 47.5615, lon: -52.7126, cqZone: 5, ituZone: 9 },
  { prefix: 'VY1', countryCode: 'CA', countryName: 'Canada', grid: 'CP20', lat: 60.7212, lon: -135.0568, cqZone: 1, ituZone: 2 },
  { prefix: 'VY', countryCode: 'CA', countryName: 'Canada', grid: 'FN86', lat: 46.2382, lon: -63.1311, cqZone: 5, ituZone: 9 },
  // Europe
  { prefix: 'DM', countryCode: 'DE', countryName: 'Germany', grid: 'JO62', lat: 52.52, lon: 13.405, cqZone: 14, ituZone: 28 },
  ...(['DA', 'DB', 'DC', 'DD', 'DE', 'DF', 'DG', 'DH', 'DJ', 'DK', 'DL', 'DN', 'DO', 'DP', 'DQ', 'DR'] as const).map((p) => ({
    prefix: p, countryCode: 'DE', countryName: 'Germany', grid: 'JO40', lat: 50.1109, lon: 8.6821, cqZone: 14, ituZone: 28,
  })),
  { prefix: 'TK', countryCode: 'FR', countryName: 'France', grid: 'JN42', lat: 42.0396, lon: 9.0129, cqZone: 15, ituZone: 28 },
  { prefix: 'F', countryCode: 'FR', countryName: 'France', grid: 'JN18', lat: 48.8566, lon: 2.3522, cqZone: 14, ituZone: 27 },
  { prefix: 'TM', countryCode: 'FR', countryName: 'France', grid: 'JN18', lat: 48.8566, lon: 2.3522, cqZone: 14, ituZone: 27 },
  { prefix: 'IT9', countryCode: 'IT', countryName: 'Italy', grid: 'JM67', lat: 37.5079, lon: 15.083, cqZone: 15, ituZone: 28 },
  { prefix: 'IS0', countryCode: 'IT', countryName: 'Italy', grid: 'JN40', lat: 39.2238, lon: 9.1217, cqZone: 15, ituZone: 28 },
  { prefix: 'IK', countryCode: 'IT', countryName: 'Italy', grid: 'JN61', lat: 41.9028, lon: 12.4964, cqZone: 15, ituZone: 28 },
  { prefix: 'IZ', countryCode: 'IT', countryName: 'Italy', grid: 'JN61', lat: 41.9028, lon: 12.4964, cqZone: 15, ituZone: 28 },
  { prefix: 'IU', countryCode: 'IT', countryName: 'Italy', grid: 'JN61', lat: 41.9028, lon: 12.4964, cqZone: 15, ituZone: 28 },
  { prefix: 'IW', countryCode: 'IT', countryName: 'Italy', grid: 'JN61', lat: 41.9028, lon: 12.4964, cqZone: 15, ituZone: 28 },
  { prefix: 'I', countryCode: 'IT', countryName: 'Italy', grid: 'JN61', lat: 41.9028, lon: 12.4964, cqZone: 15, ituZone: 28 },
  { prefix: 'EA8', countryCode: 'ES', countryName: 'Spain', grid: 'IL28', lat: 28.1235, lon: -15.4363, cqZone: 33, ituZone: 36, divisionPrefix: '34' },
  { prefix: 'EA6', countryCode: 'ES', countryName: 'Spain', grid: 'JM19', lat: 39.5696, lon: 2.6502, cqZone: 14, ituZone: 37, divisionPrefix: '49' },
  ...(['EA', 'EB', 'EC', 'ED', 'EE', 'EF', 'EG', 'EH'] as const).map((p) => ({
    prefix: p, countryCode: 'ES', countryName: 'Spain', grid: 'IN80', lat: 40.4168, lon: -3.7038, cqZone: 14, ituZone: 37,
  })),
  { prefix: 'CT', countryCode: 'PT', countryName: 'Portugal', grid: 'IM58', lat: 38.7223, lon: -9.1393, cqZone: 14, ituZone: 37 },
  ...(['PA', 'PB', 'PC', 'PD', 'PE', 'PH', 'PI'] as const).map((p) => ({
    prefix: p, countryCode: 'NL', countryName: 'Netherlands', grid: 'JO22', lat: 52.3676, lon: 4.9041, cqZone: 14, ituZone: 27,
  })),
  { prefix: 'ON', countryCode: 'BE', countryName: 'Belgium', grid: 'JO20', lat: 50.8503, lon: 4.3517, cqZone: 14, ituZone: 27 },
  { prefix: 'OO', countryCode: 'BE', countryName: 'Belgium', grid: 'JO20', lat: 50.8503, lon: 4.3517, cqZone: 14, ituZone: 27 },
  { prefix: 'OT', countryCode: 'BE', countryName: 'Belgium', grid: 'JO20', lat: 50.8503, lon: 4.3517, cqZone: 14, ituZone: 27 },
  { prefix: 'SM', countryCode: 'SE', countryName: 'Sweden', grid: 'JO99', lat: 59.3293, lon: 18.0686, cqZone: 14, ituZone: 18 },
  { prefix: 'SA', countryCode: 'SE', countryName: 'Sweden', grid: 'JO99', lat: 59.3293, lon: 18.0686, cqZone: 14, ituZone: 18 },
  { prefix: 'SK', countryCode: 'SE', countryName: 'Sweden', grid: 'JO99', lat: 59.3293, lon: 18.0686, cqZone: 14, ituZone: 18 },
  { prefix: 'LA', countryCode: 'NO', countryName: 'Norway', grid: 'JO59', lat: 59.9139, lon: 10.7522, cqZone: 14, ituZone: 18 },
  { prefix: 'LB', countryCode: 'NO', countryName: 'Norway', grid: 'JO59', lat: 59.9139, lon: 10.7522, cqZone: 14, ituZone: 18 },
  { prefix: 'OH', countryCode: 'FI', countryName: 'Finland', grid: 'KP20', lat: 60.1699, lon: 24.9384, cqZone: 15, ituZone: 18 },
  { prefix: 'OZ', countryCode: 'DK', countryName: 'Denmark', grid: 'JO65', lat: 55.6761, lon: 12.5683, cqZone: 14, ituZone: 18 },
  { prefix: 'HB9', countryCode: 'CH', countryName: 'Switzerland', grid: 'JN47', lat: 47.3769, lon: 8.5417, cqZone: 14, ituZone: 28 },
  { prefix: 'HB3', countryCode: 'CH', countryName: 'Switzerland', grid: 'JN47', lat: 47.3769, lon: 8.5417, cqZone: 14, ituZone: 28 },
  { prefix: 'OE', countryCode: 'AT', countryName: 'Austria', grid: 'JN88', lat: 48.2082, lon: 16.3738, cqZone: 15, ituZone: 28 },
  { prefix: 'SP', countryCode: 'PL', countryName: 'Poland', grid: 'KO02', lat: 52.2297, lon: 21.0122, cqZone: 15, ituZone: 28 },
  { prefix: 'SQ', countryCode: 'PL', countryName: 'Poland', grid: 'KO02', lat: 52.2297, lon: 21.0122, cqZone: 15, ituZone: 28 },
  { prefix: 'OK', countryCode: 'CZ', countryName: 'Czechia', grid: 'JO70', lat: 50.0755, lon: 14.4378, cqZone: 15, ituZone: 28 },
  { prefix: 'OL', countryCode: 'CZ', countryName: 'Czechia', grid: 'JO70', lat: 50.0755, lon: 14.4378, cqZone: 15, ituZone: 28 },
  { prefix: 'SV', countryCode: 'GR', countryName: 'Greece', grid: 'KM17', lat: 37.9838, lon: 23.7275, cqZone: 20, ituZone: 28 },
  { prefix: 'UA9', countryCode: 'RU', countryName: 'Russia', grid: 'MO06', lat: 56.8389, lon: 60.6057, cqZone: 17, ituZone: 30, divisionPrefix: '302' },
  { prefix: 'RA9', countryCode: 'RU', countryName: 'Russia', grid: 'MO06', lat: 56.8389, lon: 60.6057, cqZone: 17, ituZone: 30, divisionPrefix: '302' },
  { prefix: 'UA0', countryCode: 'RU', countryName: 'Russia', grid: 'PN53', lat: 43.1155, lon: 131.8855, cqZone: 19, ituZone: 34, divisionPrefix: '302' },
  { prefix: 'RA0', countryCode: 'RU', countryName: 'Russia', grid: 'PN53', lat: 43.1155, lon: 131.8855, cqZone: 19, ituZone: 34, divisionPrefix: '302' },
  { prefix: 'UA', countryCode: 'RU', countryName: 'Russia', grid: 'KO85', lat: 55.7558, lon: 37.6173, cqZone: 16, ituZone: 29 },
  { prefix: 'RA', countryCode: 'RU', countryName: 'Russia', grid: 'KO85', lat: 55.7558, lon: 37.6173, cqZone: 16, ituZone: 29 },
  { prefix: 'R', countryCode: 'RU', countryName: 'Russia', grid: 'KO85', lat: 55.7558, lon: 37.6173, cqZone: 16, ituZone: 29 },
  { prefix: 'UR', countryCode: 'UA', countryName: 'Ukraine', grid: 'KO50', lat: 50.4501, lon: 30.5234, cqZone: 16, ituZone: 29 },
  { prefix: 'UT', countryCode: 'UA', countryName: 'Ukraine', grid: 'KO50', lat: 50.4501, lon: 30.5234, cqZone: 16, ituZone: 29 },
  { prefix: 'UX', countryCode: 'UA', countryName: 'Ukraine', grid: 'KO50', lat: 50.4501, lon: 30.5234, cqZone: 16, ituZone: 29 },
  // Asia-Pacific & Americas
  ...(['JA', 'JH', 'JR'] as const).flatMap((p) => [
    { prefix: `${p}1`, countryCode: 'JP', countryName: 'Japan', grid: 'PM95', lat: 35.6762, lon: 139.6503, cqZone: 25, ituZone: 45 },
    { prefix: `${p}2`, countryCode: 'JP', countryName: 'Japan', grid: 'PM85', lat: 35.1815, lon: 136.9066, cqZone: 25, ituZone: 45 },
    { prefix: `${p}3`, countryCode: 'JP', countryName: 'Japan', grid: 'PM74', lat: 34.6937, lon: 135.5023, cqZone: 25, ituZone: 45 },
    { prefix: `${p}4`, countryCode: 'JP', countryName: 'Japan', grid: 'PM64', lat: 34.3853, lon: 132.4553, cqZone: 25, ituZone: 45 },
    { prefix: `${p}5`, countryCode: 'JP', countryName: 'Japan', grid: 'PM63', lat: 33.8392, lon: 132.7657, cqZone: 25, ituZone: 45 },
    { prefix: `${p}6`, countryCode: 'JP', countryName: 'Japan', grid: 'PM53', lat: 33.5902, lon: 130.4017, cqZone: 25, ituZone: 45 },
    { prefix: `${p}7`, countryCode: 'JP', countryName: 'Japan', grid: 'QM08', lat: 38.2682, lon: 140.8694, cqZone: 25, ituZone: 45 },
    { prefix: `${p}8`, countryCode: 'JP', countryName: 'Japan', grid: 'QN03', lat: 43.0618, lon: 141.3545, cqZone: 25, ituZone: 45 },
    { prefix: `${p}9`, countryCode: 'JP', countryName: 'Japan', grid: 'PM86', lat: 36.5613, lon: 136.6562, cqZone: 25, ituZone: 45 },
    { prefix: `${p}0`, countryCode: 'JP', countryName: 'Japan', grid: 'PM97', lat: 37.9161, lon: 139.0364, cqZone: 25, ituZone: 45 },
  ]),
  ...(['JA', 'JH', 'JR', 'JE', 'JF', 'JG', 'JI', 'JJ', 'JK', 'JL', 'JM', 'JN', 'JO', 'JP', 'JQ', 'JS', '7J', '7K'] as const).map((p) => ({
    prefix: p, countryCode: 'JP', countryName: 'Japan', grid: 'PM95', lat: 35.6762, lon: 139.6503, cqZone: 25, ituZone: 45,
  })),
  { prefix: 'VK1', countryCode: 'AU', countryName: 'Australia', grid: 'QF44', lat: -35.2809, lon: 149.13, cqZone: 30, ituZone: 59 },
  { prefix: 'VK2', countryCode: 'AU', countryName: 'Australia', grid: 'QF56', lat: -33.8688, lon: 151.2093, cqZone: 30, ituZone: 59 },
  { prefix: 'VK3', countryCode: 'AU', countryName: 'Australia', grid: 'QF22', lat: -37.8136, lon: 144.9631, cqZone: 30, ituZone: 59 },
  { prefix: 'VK4', countryCode: 'AU', countryName: 'Australia', grid: 'QG62', lat: -27.4698, lon: 153.0251, cqZone: 30, ituZone: 55 },
  { prefix: 'VK5', countryCode: 'AU', countryName: 'Australia', grid: 'PF95', lat: -34.9285, lon: 138.6007, cqZone: 30, ituZone: 59 },
  { prefix: 'VK6', countryCode: 'AU', countryName: 'Australia', grid: 'OF78', lat: -31.9505, lon: 115.8605, cqZone: 29, ituZone: 58 },
  { prefix: 'VK7', countryCode: 'AU', countryName: 'Australia', grid: 'QE37', lat: -42.8821, lon: 147.3272, cqZone: 30, ituZone: 59 },
  { prefix: 'VK8', countryCode: 'AU', countryName: 'Australia', grid: 'PH57', lat: -12.4634, lon: 130.8456, cqZone: 29, ituZone: 55 },
  { prefix: 'VK', countryCode: 'AU', countryName: 'Australia', grid: 'QF56', lat: -33.8688, lon: 151.2093, cqZone: 30, ituZone: 59 },
  { prefix: 'ZL1', countryCode: 'NZ', countryName: 'New Zealand', grid: 'RF73', lat: -36.8485, lon: 174.7633, cqZone: 32, ituZone: 60 },
  { prefix: 'ZL2', countryCode: 'NZ', countryName: 'New Zealand', grid: 'RE78', lat: -41.2865, lon: 174.7762, cqZone: 32, ituZone: 60 },
  { prefix: 'ZL3', countryCode: 'NZ', countryName: 'New Zealand', grid: 'RE66', lat: -43.5321, lon: 172.6362, cqZone: 32, ituZone: 60 },
  { prefix: 'ZL4', countryCode: 'NZ', countryName: 'New Zealand', grid: 'RE54', lat: -45.8788, lon: 170.5028, cqZone: 32, ituZone: 60 },
  { prefix: 'ZL', countryCode: 'NZ', countryName: 'New Zealand', grid: 'RF73', lat: -36.8485, lon: 174.7633, cqZone: 32, ituZone: 60 },
  { prefix: 'PY1', countryCode: 'BR', countryName: 'Brazil', grid: 'GG87', lat: -22.9068, lon: -43.1729, cqZone: 11, ituZone: 15 },
  { prefix: 'PY', countryCode: 'BR', countryName: 'Brazil', grid: 'GG66', lat: -23.5505, lon: -46.6333, cqZone: 11, ituZone: 15 },
  { prefix: 'PP', countryCode: 'BR', countryName: 'Brazil', grid: 'GG66', lat: -23.5505, lon: -46.6333, cqZone: 11, ituZone: 15 },
  { prefix: 'PU', countryCode: 'BR', countryName: 'Brazil', grid: 'GG66', lat: -23.5505, lon: -46.6333, cqZone: 11, ituZone: 15 },
  { prefix: 'LU', countryCode: 'AR', countryName: 'Argentina', grid: 'GF05', lat: -34.6037, lon: -58.3816, cqZone: 13, ituZone: 14 },
  { prefix: 'CE', countryCode: 'CL', countryName: 'Chile', grid: 'FF46', lat: -33.4489, lon: -70.6693, cqZone: 12, ituZone: 14 },
  { prefix: 'XE', countryCode: 'MX', countryName: 'Mexico', grid: 'EK09', lat: 19.4326, lon: -99.1332, cqZone: 6, ituZone: 10 },
  { prefix: 'BY', countryCode: 'CN', countryName: 'China', grid: 'OM89', lat: 39.9042, lon: 116.4074, cqZone: 24, ituZone: 44 },
  { prefix: 'BA', countryCode: 'CN', countryName: 'China', grid: 'OM89', lat: 39.9042, lon: 116.4074, cqZone: 24, ituZone: 44 },
  { prefix: 'BD', countryCode: 'CN', countryName: 'China', grid: 'OM89', lat: 39.9042, lon: 116.4074, cqZone: 24, ituZone: 44 },
  { prefix: 'BG', countryCode: 'CN', countryName: 'China', grid: 'OM89', lat: 39.9042, lon: 116.4074, cqZone: 24, ituZone: 44 },
  { prefix: 'BH', countryCode: 'CN', countryName: 'China', grid: 'OM89', lat: 39.9042, lon: 116.4074, cqZone: 24, ituZone: 44 },
  { prefix: 'BV', countryCode: 'TW', countryName: 'Taiwan', grid: 'PL05', lat: 25.033, lon: 121.5654, cqZone: 24, ituZone: 44 },
  { prefix: 'HL', countryCode: 'KR', countryName: 'South Korea', grid: 'PM37', lat: 37.5665, lon: 126.978, cqZone: 25, ituZone: 44 },
  { prefix: 'DS', countryCode: 'KR', countryName: 'South Korea', grid: 'PM37', lat: 37.5665, lon: 126.978, cqZone: 25, ituZone: 44 },
  { prefix: 'VU', countryCode: 'IN', countryName: 'India', grid: 'ML88', lat: 28.6139, lon: 77.209, cqZone: 22, ituZone: 41 },
  { prefix: '4X', countryCode: 'IL', countryName: 'Israel', grid: 'KM72', lat: 32.0853, lon: 34.7818, cqZone: 20, ituZone: 39 },
  { prefix: '4Z', countryCode: 'IL', countryName: 'Israel', grid: 'KM72', lat: 32.0853, lon: 34.7818, cqZone: 20, ituZone: 39 },
].sort((a, b) => b.prefix.length - a.prefix.length);

export interface CallsignPrefixGeoInfo {
  countryCode: string;
  countryName: string;
  divisionPrefix: string;
  cqZone: number;
  ituZone: number;
  callArea?: string;
  operatorType: 'HR' | 'HAM';
  qth: QthLocation;
}

export function resolvePrefixCountryInfo(callsign: string): CallsignPrefixGeoInfo | null {
  const cleaned = callsign.trim().toUpperCase().replace(/[^A-Z0-9/]/g, '');
  if (!cleaned) return null;
  const base = cleaned.split('/')[0];

  // Match non-ham HR & provisional SWL division call signs (e.g. 26HR001, 44HR001, 26SWL452)
  const hrMatch = /^(\d{1,3})(?:HR|SWL)\d+$/.exec(base);
  if (hrMatch) {
    const div = String(Number(hrMatch[1]));
    const spec = HR_COUNTRY_LIST.find((c) => c.division === div);
    if (spec) {
      return {
        countryCode: spec.code,
        countryName: spec.name,
        divisionPrefix: spec.division,
        cqZone: spec.cqZone,
        ituZone: spec.ituZone,
        callArea: spec.division,
        operatorType: 'HR',
        qth: { ...spec.defaultQth },
      };
    }
  }

  for (const entry of CALLSIGN_PREFIX_ENTRIES) {
    if (base.startsWith(entry.prefix)) {
      const countrySpec = getHrCountrySpec(entry.countryCode);
      const areaMatch = /^\D*(\d)/.exec(base);
      return {
        countryCode: entry.countryCode,
        countryName: entry.countryName,
        divisionPrefix: entry.divisionPrefix ?? countrySpec.division,
        cqZone: entry.cqZone ?? countrySpec.cqZone,
        ituZone: entry.ituZone ?? countrySpec.ituZone,
        callArea: areaMatch?.[1],
        operatorType: 'HAM',
        qth: {
          lat: entry.lat,
          lon: entry.lon,
          grid: maidenheadFromLatLon(entry.lat, entry.lon),
        },
      };
    }
  }

  // Match full FCC United States ham prefix blocks (W/K/N 1-2 letters + call district 0..9, A[A-L]0..9)
  const usMatch = /^(?:[WKN][A-Z]?|A[A-L])([0-9])[A-Z]{1,4}$/.exec(base);
  if (usMatch) {
    const district = usMatch[1];
    const block = US_DISTRICT_BLOCKS[district] ?? US_DISTRICT_BLOCKS['2'];
    const usSpec = getHrCountrySpec('US');
    return {
      countryCode: usSpec.code,
      countryName: usSpec.name,
      divisionPrefix: usSpec.division,
      cqZone: block.cqZone,
      ituZone: block.ituZone,
      callArea: district,
      operatorType: 'HAM',
      qth: {
        lat: block.lat,
        lon: block.lon,
        grid: maidenheadFromLatLon(block.lat, block.lon),
      },
    };
  }

  return null;
}

export function resolveGridForCallsign(
  callsign: string,
  knownStations: Array<{ callsign: string; qth?: { grid?: string } }> = [],
  registryRecords: Array<{ callsign: string; grid?: string }> = []
): string {
  const cleaned = callsign.trim().toUpperCase().replace(/[^A-Z0-9/]/g, '');
  if (!cleaned) return '';
  const base = cleaned.split('/')[0];

  const regMatch = registryRecords.find(
    (r) => r.callsign.trim().toUpperCase() === cleaned || r.callsign.trim().toUpperCase().split('/')[0] === base
  );
  if (regMatch?.grid?.trim()) {
    return regMatch.grid.trim().toUpperCase();
  }

  const liveMatch = knownStations.find(
    (s) => s.callsign.trim().toUpperCase() === cleaned || s.callsign.trim().toUpperCase().split('/')[0] === base
  );
  if (liveMatch?.qth?.grid?.trim()) {
    return liveMatch.qth.grid.trim().toUpperCase();
  }

  return resolvePrefixCountryInfo(cleaned)?.qth.grid ?? '';
}

export const DX_CLUSTER_SPOT_TTL_MS = 30 * 60 * 1000;

export function pruneExpiredClusterSpots<T extends { createdAt?: number }>(
  spots: readonly T[],
  nowMs = Date.now(),
  ttlMs = DX_CLUSTER_SPOT_TTL_MS
): T[] {
  return spots.filter((spot) => {
    if (typeof spot.createdAt !== 'number' || !Number.isFinite(spot.createdAt)) return false;
    const ageMs = nowMs - spot.createdAt;
    return ageMs >= -60_000 && ageMs < ttlMs;
  });
}

// ---------------------------------------------------------------------------
// 2. RTTY Baudot FSK Codec, PCM Modulator & Goertzel DSP Demodulator
// ---------------------------------------------------------------------------

export const RTTY_MARK_HZ = 2125;
export const RTTY_SPACE_HZ = 2295;
export const RTTY_BAUD = 45.45;
export const RTTY_BIT_MS = 1000 / RTTY_BAUD; // ~22 ms
export const RTTY_FINE_STEP_HZ = 10;
export const RTTY_FINE_MIN_HZ = -500;
export const RTTY_FINE_MAX_HZ = 500;

export const DEFAULT_RTTY_CONFIG = {
  baudRate: 45.45 as 45.45 | 50 | 75,
  shiftHz: 170 as 170 | 425 | 850,
  markHz: 2125 as 1275 | 2125,
  fineOffsetHz: 0,
  reversePolarity: false,
  uos: true,
};

export type RttyCodecConfig = typeof DEFAULT_RTTY_CONFIG;

export function clampAndStepRttyFineOffset(offsetHz: number): number {
  if (!Number.isFinite(offsetHz)) return 0;
  const stepped = Math.round(offsetHz / RTTY_FINE_STEP_HZ) * RTTY_FINE_STEP_HZ;
  const clamped = Math.max(RTTY_FINE_MIN_HZ, Math.min(RTTY_FINE_MAX_HZ, stepped));
  return clamped === 0 ? 0 : clamped;
}

export function stepRttyFineOffset(currentOffsetHz: number, deltaSteps: number): number {
  const base = clampAndStepRttyFineOffset(currentOffsetHz);
  return clampAndStepRttyFineOffset(base + deltaSteps * RTTY_FINE_STEP_HZ);
}

export function findNearestRttySignalOffsetHz(
  stations: Array<{
    band: BandId;
    isTransmitting: boolean;
    mode: string;
    freqOffsetHz: number;
    propagationOpen: boolean;
  }>,
  activeBand: BandId
): number | null {
  const candidates = stations.filter(
    (s) =>
      s.band === activeBand &&
      s.isTransmitting &&
      s.propagationOpen &&
      Math.abs(s.freqOffsetHz) <= 1500
  );
  if (candidates.length === 0) return null;
  // Prefer RTTY stations first, then closest in frequency
  candidates.sort((a, b) => {
    const aRtty = a.mode === 'RTTY' ? 0 : 1;
    const bRtty = b.mode === 'RTTY' ? 0 : 1;
    if (aRtty !== bRtty) return aRtty - bRtty;
    return Math.abs(a.freqOffsetHz) - Math.abs(b.freqOffsetHz);
  });
  return Math.round(candidates[0].freqOffsetHz);
}

export function getRttyMarkSpaceFreqs(config: Partial<RttyCodecConfig> = {}): {
  markHz: number;
  spaceHz: number;
  centerHz: number;
  fineOffsetHz: number;
  baudRate: number;
  bitMs: number;
  reversePolarity: boolean;
  uos: boolean;
} {
  const baseMark = config.markHz ?? DEFAULT_RTTY_CONFIG.markHz;
  const shift = config.shiftHz ?? DEFAULT_RTTY_CONFIG.shiftHz;
  const baudRate = config.baudRate ?? DEFAULT_RTTY_CONFIG.baudRate;
  const reversePolarity = config.reversePolarity ?? false;
  const uos = config.uos ?? true;
  const rawOffset = Number.isFinite(config.fineOffsetHz) ? (config.fineOffsetHz as number) : 0;
  const fineOffsetHz = Math.max(RTTY_FINE_MIN_HZ, Math.min(RTTY_FINE_MAX_HZ, Math.round(rawOffset)));

  // Standard high-tones convention puts Space higher than Mark (2125 / 2295 Hz); REV swaps them
  const normalMark = Math.max(200, baseMark + fineOffsetHz);
  const normalSpace = Math.max(200 + shift, baseMark + shift + fineOffsetHz);
  const markHz = reversePolarity ? normalSpace : normalMark;
  const spaceHz = reversePolarity ? normalMark : normalSpace;
  const centerHz = Math.round((markHz + spaceHz) / 2);

  return {
    markHz,
    spaceHz,
    centerHz,
    fineOffsetHz: fineOffsetHz === 0 ? 0 : fineOffsetHz,
    baudRate,
    bitMs: 1000 / baudRate,
    reversePolarity,
    uos,
  };
}

export function getStandardRttyFrequency(bandId: BandId): number {
  const map: Record<BandId, number> = {
    '10m': 28_085_000,
    '12m': 24_922_000,
    '15m': 21_085_000,
    '17m': 18_104_000,
    '20m': 14_085_000,
    '30m': 10_142_000,
    '40m': 7_045_000,
    '60m': 5_366_500,
    '80m': 3_585_000,
    '160m': 1_838_000,
  };
  return map[bandId] ?? getBandSpec(bandId).defaultHz;
}

const ITA2_LTRS_SHIFT = 0b11111; // 31
const ITA2_FIGS_SHIFT = 0b11011; // 27

const LTRS_TO_CODE: Record<string, number> = {
  E: 0b00001, '\n': 0b00010, A: 0b00011, ' ': 0b00100, S: 0b00101, I: 0b00110, U: 0b00111,
  '\r': 0b01000, D: 0b01001, R: 0b01010, J: 0b01011, N: 0b01100, F: 0b01101, C: 0b01110, K: 0b01111,
  T: 0b10000, Z: 0b10001, L: 0b10010, W: 0b10011, H: 0b10100, Y: 0b10101, P: 0b10110, Q: 0b10111,
  O: 0b11000, B: 0b11001, G: 0b11010, M: 0b11100, X: 0b11101, V: 0b11110,
};

const FIGS_TO_CODE: Record<string, number> = {
  '3': 0b00001, '\n': 0b00010, '-': 0b00011, ' ': 0b00100, "'": 0b00101, '8': 0b00110, '7': 0b00111,
  '\r': 0b01000, '4': 0b01010, ',': 0b01100, '!': 0b01101, ':': 0b01110, '(': 0b01111,
  '5': 0b10000, '+': 0b10001, ')': 0b10010, '2': 0b10011, '6': 0b10101, '0': 0b10110, '1': 0b10111,
  '9': 0b11000, '?': 0b11001, '&': 0b11010, '.': 0b11100, '/': 0b11101, '=': 0b11110,
};

const CODE_TO_LTRS: Record<number, string> = {};
const CODE_TO_FIGS: Record<number, string> = {};
for (const [ch, code] of Object.entries(LTRS_TO_CODE)) CODE_TO_LTRS[code] = ch;
for (const [ch, code] of Object.entries(FIGS_TO_CODE)) CODE_TO_FIGS[code] = ch;

export function sanitizeRttyText(text: string, maxLen = 160): string {
  return text.toUpperCase().replace(/[^A-Z0-9 .,/+\-?!:=()'\n\r]/g, '').slice(0, maxLen);
}

/**
 * Encodes text into ITA2 5-bit Baudot characters (automatically emitting LTRS/FIGS shift words).
 */
export function encodeBaudotChars(text: string, uos = false): number[] {
  const clean = sanitizeRttyText(text);
  const words: number[] = [ITA2_LTRS_SHIFT];
  let shift: 'LTRS' | 'FIGS' = 'LTRS';

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === ' ') {
      words.push(0b00100);
      if (uos) shift = 'LTRS';
      continue;
    }
    if (ch in LTRS_TO_CODE) {
      if (shift !== 'LTRS') {
        words.push(ITA2_LTRS_SHIFT);
        shift = 'LTRS';
      }
      words.push(LTRS_TO_CODE[ch]);
    } else if (ch in FIGS_TO_CODE) {
      if (shift !== 'FIGS') {
        words.push(ITA2_FIGS_SHIFT);
        shift = 'FIGS';
      }
      words.push(FIGS_TO_CODE[ch]);
    }
  }
  return words;
}

export function decodeBaudotChars(words: number[], uos = false): string {
  let shift: 'LTRS' | 'FIGS' = 'LTRS';
  let out = '';
  for (const w of words) {
    const code = w & 0b11111;
    if (code === ITA2_LTRS_SHIFT) {
      shift = 'LTRS';
      continue;
    }
    if (code === ITA2_FIGS_SHIFT) {
      shift = 'FIGS';
      continue;
    }
    if (code === 0b00100) {
      out += ' ';
      if (uos) shift = 'LTRS';
      continue;
    }
    const ch = shift === 'LTRS' ? CODE_TO_LTRS[code] : CODE_TO_FIGS[code];
    if (ch) out += ch;
  }
  return out;
}

export interface RttyToneSegment {
  freqHz: number;
  durationMs: number;
  isMark: boolean;
}

/**
 * Generates exact FSK Mark/Space tone timeline (start bit + 5 LSB-first data bits + 1.5 stop bits).
 */
export function rttyMarkSpaceTimeline(
  text: string,
  config: Partial<RttyCodecConfig> = {}
): RttyToneSegment[] {
  const { markHz, spaceHz, bitMs, uos } = getRttyMarkSpaceFreqs(config);
  const words = encodeBaudotChars(text, uos);
  const segments: RttyToneSegment[] = [
    // Brief carrier mark preamble (diddle idle)
    { freqHz: markHz, durationMs: 110, isMark: true },
  ];

  for (const word of words) {
    // Start bit (Space = 0)
    segments.push({ freqHz: spaceHz, durationMs: bitMs, isMark: false });
    // 5 data bits LSB-first
    for (let b = 0; b < 5; b++) {
      const bit = (word >> b) & 1;
      segments.push({
        freqHz: bit === 1 ? markHz : spaceHz,
        durationMs: bitMs,
        isMark: bit === 1,
      });
    }
    // 1.5 stop bits (Mark = 1)
    segments.push({ freqHz: markHz, durationMs: bitMs * 1.5, isMark: true });
  }
  segments.push({ freqHz: markHz, durationMs: 65, isMark: true });
  return segments;
}

export function rttyDurationMs(text: string, config: Partial<RttyCodecConfig> = {}): number {
  const segs = rttyMarkSpaceTimeline(text, config);
  let total = 0;
  for (const s of segs) total += s.durationMs;
  return Math.round(total);
}

/**
 * Synthesizes phase-continuous FSK PCM audio for RTTY transmission or DSP loopback testing.
 */
export function synthesizeRttyAudioPcm(
  text: string,
  sampleRate = 16000,
  config: Partial<RttyCodecConfig> = {}
): Float32Array {
  const segs = rttyMarkSpaceTimeline(text, config);
  const totalSamples = segs.reduce((acc, s) => acc + Math.max(1, Math.round((s.durationMs / 1000) * sampleRate)), 0);
  const out = new Float32Array(totalSamples);

  let phase = 0;
  let offset = 0;
  for (const seg of segs) {
    const count = Math.max(1, Math.round((seg.durationMs / 1000) * sampleRate));
    const phaseInc = (2 * Math.PI * seg.freqHz) / sampleRate;
    for (let i = 0; i < count && offset < out.length; i++) {
      out[offset++] = Math.sin(phase) * 0.72;
      phase += phaseInc;
      if (phase > Math.PI * 2) phase -= Math.PI * 2;
    }
  }
  return out;
}

function goertzelPower(samples: Float32Array, start: number, len: number, targetHz: number, sampleRate: number): number {
  const omega = (2 * Math.PI * targetHz) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let q1 = 0;
  let q2 = 0;
  const end = Math.min(samples.length, start + len);
  for (let i = start; i < end; i++) {
    const q0 = coeff * q1 - q2 + samples[i];
    q2 = q1;
    q1 = q0;
  }
  return q1 * q1 + q2 * q2 - q1 * q2 * coeff;
}

/**
 * Real Goertzel dual-tone FSK DSP demodulator: recovers ITA2 Baudot characters from audio PCM.
 */
export function demodulateRttyPcm(
  samples: Float32Array,
  sampleRate = 16000,
  config: Partial<RttyCodecConfig> = {}
): { text: string; words: number[]; markSnrRatio: number } {
  const { markHz, spaceHz, baudRate, uos } = getRttyMarkSpaceFreqs(config);
  const bitSamples = sampleRate / baudRate;
  const winLen = Math.max(48, Math.round(bitSamples * 0.45));

  const decisionAt = (centerIdx: number): { isMark: boolean; markPwr: number; spacePwr: number } => {
    const start = Math.max(0, Math.round(centerIdx - winLen / 2));
    const markPwr = goertzelPower(samples, start, winLen, markHz, sampleRate);
    const spacePwr = goertzelPower(samples, start, winLen, spaceHz, sampleRate);
    return { isMark: markPwr >= spacePwr, markPwr, spacePwr };
  };

  const words: number[] = [];
  const scanStep = Math.max(6, Math.round(bitSamples / 18));
  let idx = Math.round(winLen / 2);
  let prevMark = true;
  let totalRatio = 0;
  let ratioCount = 0;

  while (idx + Math.round(bitSamples * 7.2) < samples.length) {
    const d = decisionAt(idx);
    if (prevMark && !d.isMark) {
      // Refine falling edge locally to within +/- scanStep
      let edge = idx;
      while (edge > winLen / 2 && !decisionAt(edge - 4).isMark) {
        edge -= 4;
      }
      // Verify start bit center is Space
      const startCenter = edge + bitSamples * 0.5;
      const startDec = decisionAt(startCenter);
      if (!startDec.isMark) {
        let word = 0;
        for (let b = 0; b < 5; b++) {
          const bitCenter = edge + bitSamples * (1.5 + b);
          const bitDec = decisionAt(bitCenter);
          if (bitDec.isMark) word |= 1 << b;
          const hi = Math.max(bitDec.markPwr, bitDec.spacePwr);
          const lo = Math.max(1e-6, Math.min(bitDec.markPwr, bitDec.spacePwr));
          totalRatio += hi / lo;
          ratioCount += 1;
        }
        const stopCenter = edge + bitSamples * 6.75;
        const stopDec = decisionAt(stopCenter);
        if (stopDec.isMark) {
          words.push(word);
          // Jump to mid-stop-bit so next falling edge triggers cleanly
          idx = Math.round(edge + bitSamples * 6.8);
          prevMark = true;
          continue;
        }
      }
    }
    prevMark = d.isMark;
    idx += scanStep;
  }

  return {
    text: decodeBaudotChars(words, uos),
    words,
    markSnrRatio: ratioCount > 0 ? Number((totalRatio / ratioCount).toFixed(1)) : 1,
  };
}

// ---------------------------------------------------------------------------
// 3. FT8 / Digital 8-GFSK Encoder & Parser (6.25 Hz tone spacing, 15s slots)
// ---------------------------------------------------------------------------

export function sanitizeFt8Message(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9 /+\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 28);
}

export function sanitizeFt8DraftInput(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9 /+\-]/g, '').replace(/\s+/g, ' ').trimStart().slice(0, 28);
}

export function formatFt8Cq(callsign: string, grid: string): string {
  return `CQ ${callsign.toUpperCase()} ${grid.toUpperCase().slice(0, 4)}`;
}

export function formatFt8Reply(dxCall: string, myCall: string, myGridOrReport: string): string {
  return `${dxCall.toUpperCase()} ${myCall.toUpperCase()} ${myGridOrReport.toUpperCase()}`.slice(0, 28);
}

export function parseFt8Message(message: string): {
  isCq: boolean;
  toCall: string;
  fromCall: string;
  extra: string;
} {
  const parts = sanitizeFt8Message(message).split(' ').filter(Boolean);
  if (parts[0] === 'CQ') {
    // Handle both `CQ DX CALL GRID` (4+ tokens) and `CQ DX CALL` (3 tokens where token[1] is modifier like DX/POTA/EU)
    const secondIsQualifier = parts.length >= 3 && !/\d/.test(parts[1]);
    const isDirected = parts.length >= 4 || secondIsQualifier;
    return {
      isCq: true,
      toCall: isDirected ? `${parts[0]} ${parts[1]}` : 'CQ',
      fromCall: isDirected ? parts[2] ?? '' : parts[1] ?? '',
      extra: isDirected ? parts[3] ?? '' : parts[2] ?? '',
    };
  }
  return {
    isCq: false,
    toCall: parts[0] ?? '',
    fromCall: parts[1] ?? '',
    extra: parts.slice(2).join(' '),
  };
}

export function canAutoReplyFt8Row(
  row: { direction: 'RX' | 'TX'; isCq: boolean; callsign: string; message?: string },
  myCallsign: string
): boolean {
  const parsedFrom = row.message ? parseFt8Message(row.message).fromCall : '';
  const dx = (row.callsign || parsedFrom).trim().toUpperCase();
  const mine = myCallsign.trim().toUpperCase();
  return row.direction === 'RX' && row.isCq && Boolean(dx) && dx !== mine;
}

export function buildFt8AutoReplyPayload(
  row: { callsign: string; audioFreqHz: number; message?: string },
  myCallsign: string,
  myGrid: string,
  fallbackAudioFreqHz = 1250
): { dxCall: string; message: string; audioFreqHz: number } {
  const parsedFrom = row.message ? parseFt8Message(row.message).fromCall : '';
  const dxCall = (row.callsign || parsedFrom).trim().toUpperCase();
  const grid4 = myGrid.trim().toUpperCase().slice(0, 4) || 'IO91';
  const audioFreqHz =
    Number.isFinite(row.audioFreqHz) && row.audioFreqHz >= 200 && row.audioFreqHz <= 3000
      ? Math.round(row.audioFreqHz)
      : fallbackAudioFreqHz;
  return {
    dxCall,
    message: formatFt8Reply(dxCall, myCallsign, grid4),
    audioFreqHz,
  };
}

export function buildFt8RowClickDraft(
  row: { direction?: 'RX' | 'TX'; isCq?: boolean; callsign: string; snrDb?: number; audioFreqHz: number; message?: string },
  myCallsign: string,
  myGrid: string,
  fallbackAudioFreqHz = 1250
): { dxCall: string; message: string; audioFreqHz: number } {
  const base = buildFt8AutoReplyPayload(row, myCallsign, myGrid, fallbackAudioFreqHz);
  if (!row.message || row.isCq) {
    return base;
  }
  const parsed = parseFt8Message(row.message);
  const dxCall = (parsed.fromCall || base.dxCall).trim().toUpperCase();
  const extra = parsed.extra.trim().toUpperCase();
  const rpt = formatFt8SnrReport(typeof row.snrDb === 'number' ? row.snrDb : -7);

  let nextPayload: string;
  if (/^(RR73|RRR)$/.test(extra)) {
    nextPayload = '73';
  } else if (extra === '73') {
    nextPayload = '73';
  } else if (/^R[+-]\d{2}$/.test(extra)) {
    nextPayload = 'RR73';
  } else if (/^[+-]\d{2}$/.test(extra)) {
    nextPayload = `R${rpt}`;
  } else if (/^[A-R]{2}[0-9]{2}$/.test(extra)) {
    nextPayload = rpt;
  } else {
    nextPayload = myGrid.trim().toUpperCase().slice(0, 4) || 'IO91';
  }

  return {
    dxCall,
    message: formatFt8Reply(dxCall, myCallsign, nextPayload),
    audioFreqHz: base.audioFreqHz,
  };
}

export function formatFt8SnrReport(snrDb: number): string {
  const clamped = Math.max(-24, Math.min(24, Math.round(snrDb)));
  const absStr = String(Math.abs(clamped)).padStart(2, '0');
  return clamped >= 0 ? `+${absStr}` : `-${absStr}`;
}

export function resolveFt8ReportTarget(params: {
  ft8DxCall: string;
  ft8Message: string;
  ft8Log: Array<{ direction: 'RX' | 'TX'; callsign: string; snrDb: number; audioFreqHz: number; message?: string }>;
  myCallsign: string;
  fallbackAudioFreqHz?: number;
  activeStations?: Array<{
    callsign: string;
    snrDb: number;
    inPassband?: boolean;
    propagationOpen?: boolean;
  }>;
}): { dxCall: string; report: string; message: string; audioFreqHz: number } | null {
  const mine = params.myCallsign.trim().toUpperCase();
  let dxCall = params.ft8DxCall.trim().toUpperCase();

  if (!dxCall || dxCall === mine) {
    const parsed = parseFt8Message(params.ft8Message);
    if (parsed.toCall && parsed.toCall !== 'CQ' && !parsed.toCall.startsWith('CQ ') && parsed.toCall !== mine) {
      dxCall = parsed.toCall;
    } else if (parsed.fromCall && parsed.fromCall !== 'CQ' && parsed.fromCall !== mine) {
      dxCall = parsed.fromCall;
    }
  }

  const matchingRow = dxCall
    ? params.ft8Log.find((r) => r.direction === 'RX' && r.callsign.trim().toUpperCase() === dxCall)
    : undefined;
  const fallbackRow = params.ft8Log.find(
    (r) => r.direction === 'RX' && r.callsign.trim().toUpperCase() && r.callsign.trim().toUpperCase() !== mine
  );

  if (!dxCall && fallbackRow) {
    dxCall = fallbackRow.callsign.trim().toUpperCase();
  }

  if (!dxCall) {
    const txReplyRow = params.ft8Log.find((r) => {
      if (r.direction !== 'TX' || !r.message) return false;
      const p = parseFt8Message(r.message);
      return Boolean(p.toCall && p.toCall !== 'CQ' && !p.toCall.startsWith('CQ ') && p.toCall !== mine);
    });
    if (txReplyRow?.message) {
      dxCall = parseFt8Message(txReplyRow.message).toCall.toUpperCase();
    }
  }

  const matchingStation = params.activeStations?.find(
    (s) => s.callsign.trim().toUpperCase() === dxCall && dxCall !== ''
  );
  const bestStation =
    params.activeStations?.find(
      (s) => s.callsign.trim().toUpperCase() !== mine && s.inPassband && s.propagationOpen !== false
    ) ??
    params.activeStations?.find(
      (s) => s.callsign.trim().toUpperCase() !== mine && s.propagationOpen !== false
    ) ??
    params.activeStations?.find((s) => s.callsign.trim().toUpperCase() && s.callsign.trim().toUpperCase() !== mine);

  if (!dxCall && bestStation) {
    dxCall = bestStation.callsign.trim().toUpperCase();
  }
  if (!dxCall) return null;

  const refRow = matchingRow ?? (fallbackRow?.callsign.trim().toUpperCase() === dxCall ? fallbackRow : undefined);
  const stationForReport = matchingStation ?? (bestStation?.callsign.trim().toUpperCase() === dxCall ? bestStation : undefined);
  const report = refRow
    ? formatFt8SnrReport(refRow.snrDb)
    : stationForReport
    ? formatFt8SnrReport(stationForReport.snrDb)
    : '-07';
  const audioFreqHz =
    refRow && Number.isFinite(refRow.audioFreqHz) && refRow.audioFreqHz >= 200 && refRow.audioFreqHz <= 3000
      ? Math.round(refRow.audioFreqHz)
      : params.fallbackAudioFreqHz ?? 1250;

  return {
    dxCall,
    report,
    message: formatFt8Reply(dxCall, mine, report),
    audioFreqHz,
  };
}

const COSTAS_ARRAY = [3, 1, 4, 0, 6, 5, 2];

// True WSJT-X FT8 standard parameters: 79 symbols at 6.25 baud (160 ms/symbol) = 12.64 s, 6.25 Hz tone spacing
export const FT8_TONE_SPACING_HZ = 6.25;
export const FT8_SYMBOL_MS = 160;
export const FT8_SYMBOL_COUNT = 79;
export const FT8_TX_DURATION_MS = FT8_SYMBOL_COUNT * FT8_SYMBOL_MS; // 12,640 ms

/**
 * Generates a realistic 79-symbol FT8 8-FSK tone index stream (values 0..7) with Costas sync arrays
 * at symbols 0..6, 36..42, 72..78.
 */
export function encodeFt8Tones(message: string): number[] {
  const clean = sanitizeFt8Message(message);
  const tones = new Array<number>(79).fill(0);

  // Place Costas 7x7 sync arrays
  for (let i = 0; i < 7; i++) {
    tones[i] = COSTAS_ARRAY[i];
    tones[36 + i] = COSTAS_ARRAY[i];
    tones[72 + i] = COSTAS_ARRAY[i];
  }

  // Deterministic pseudo-LDPC payload mapping into the 58 data symbols (7..35 and 43..71)
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const dataIndices: number[] = [];
  for (let i = 7; i <= 35; i++) dataIndices.push(i);
  for (let i = 43; i <= 71; i++) dataIndices.push(i);

  for (let k = 0; k < dataIndices.length; k++) {
    const ch = clean.charCodeAt(k % Math.max(1, clean.length)) || 32;
    const mixed = (hash ^ (ch * (k + 13)) ^ (k * 97)) >>> 0;
    tones[dataIndices[k]] = mixed % 8;
  }

  return tones;
}

/**
 * Error function approximation (Abramowitz & Stegun 7.1.26) for authentic WSJT-X GFSK pulse shaping.
 */
function approxErf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

/**
 * Synthesizes authentic WSJT-X 8-GFSK FT8 baseband audio PCM:
 * - 6.25 baud (160 ms per symbol, 79 symbols = 12.64 s)
 * - 6.25 Hz tone spacing (50 Hz total occupied bandwidth)
 * - Phase-continuous Gaussian frequency pulse shaping (BT = 2.0) + raised-cosine onset/release
 * Always play back at playbackRate = 1.0 for exact audio frequencies.
 */
export function synthesizeFt8AudioPcm(
  tones: number[],
  baseFreqHz = 1250,
  sampleRate = 24000,
  symbolDurationMs = FT8_SYMBOL_MS
): Float32Array {
  if (tones.length === 0) return new Float32Array(0);
  const clampedBaseHz = Math.max(200, Math.min(3000, Number.isFinite(baseFreqHz) ? baseFreqHz : 1250));
  const samplesPerSymbol = Math.max(16, Math.round((symbolDurationMs / 1000) * sampleRate));
  const totalSamples = tones.length * samplesPerSymbol;
  const out = new Float32Array(totalSamples);

  // Precompute 3-symbol Gaussian frequency shaping pulse (BT = 2.0, WSJT-X FT8 standard)
  const bt = 2.0;
  const c = Math.PI * Math.sqrt(2 / Math.log(2)) * bt;
  const pulseLen = samplesPerSymbol * 3;
  const pulse = new Float32Array(pulseLen);
  for (let i = 0; i < pulseLen; i++) {
    const t = (i + 0.5) / samplesPerSymbol - 1.5; // -1.5 .. +1.5 symbols
    pulse[i] = 0.5 * (approxErf(c * (t + 0.5)) - approxErf(c * (t - 0.5)));
  }

  // Convolve tone offsets with GFSK pulse (edge-padded with first/last symbol tones so ends hold exact pitch)
  const instFreqHz = new Float32Array(totalSamples);
  const firstTone = Math.max(0, Math.min(7, Math.round(tones[0])));
  const lastTone = Math.max(0, Math.min(7, Math.round(tones[tones.length - 1])));

  for (let sym = -1; sym <= tones.length; sym++) {
    const toneIdx =
      sym < 0 ? firstTone : sym >= tones.length ? lastTone : Math.max(0, Math.min(7, Math.round(tones[sym])));
    const freqDelta = toneIdx * FT8_TONE_SPACING_HZ;
    if (freqDelta === 0) continue;
    const baseSample = (sym - 1) * samplesPerSymbol;
    const iStart = Math.max(0, -baseSample);
    const iEnd = Math.min(pulseLen, totalSamples - baseSample);
    for (let i = iStart; i < iEnd; i++) {
      instFreqHz[baseSample + i] += freqDelta * pulse[i];
    }
  }

  const rampSamples = Math.min(Math.round(sampleRate * 0.015), Math.floor(samplesPerSymbol * 0.25));
  const twoPiOverFs = (2 * Math.PI) / sampleRate;
  let phase = 0;

  for (let n = 0; n < totalSamples; n++) {
    const freqHz = clampedBaseHz + instFreqHz[n];
    phase += twoPiOverFs * freqHz;
    if (phase > Math.PI * 2) phase -= Math.PI * 2;

    let env = 1;
    if (n < rampSamples) {
      env = 0.5 * (1 - Math.cos((Math.PI * n) / Math.max(1, rampSamples)));
    } else if (n >= totalSamples - rampSamples) {
      const rem = totalSamples - 1 - n;
      env = 0.5 * (1 - Math.cos((Math.PI * rem) / Math.max(1, rampSamples)));
    }
    out[n] = Math.sin(phase) * 0.72 * env;
  }

  return out;
}

export function getFt8SlotInfo(nowMs = Date.now()): {
  slotIndex: number;
  isEvenSlot: boolean;
  elapsedSec: number;
  remainingSec: number;
  utcTimeStr: string;
} {
  const d = new Date(nowMs);
  const secInMin = d.getUTCSeconds() + d.getUTCMilliseconds() / 1000;
  const slotIndex = Math.floor(secInMin / 15) % 4;
  const elapsedSec = secInMin % 15;
  const remainingSec = Math.max(0, 15 - elapsedSec);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(Math.floor(d.getUTCSeconds() / 15) * 15).padStart(2, '0');
  return {
    slotIndex,
    isEvenSlot: slotIndex % 2 === 0,
    elapsedSec: Number(elapsedSec.toFixed(1)),
    remainingSec: Number(remainingSec.toFixed(1)),
    utcTimeStr: `${hh}${mm}${ss}`,
  };
}

// Recommended standard FT8 sub-band frequencies
export function getStandardFt8Frequency(bandId: BandId): number {
  const map: Record<BandId, number> = {
    '10m': 28_074_000,
    '12m': 24_915_000,
    '15m': 21_074_000,
    '17m': 18_100_000,
    '20m': 14_074_000,
    '30m': 10_136_000,
    '40m': 7_074_000,
    '60m': 5_357_000,
    '80m': 3_573_000,
    '160m': 1_840_000,
  };
  return map[bandId] ?? getBandSpec(bandId).defaultHz;
}

// ---------------------------------------------------------------------------
// 4. SSTV Scanline Pixel Codec (128 x 96 RGB + VIS + 1200/1500-2300 Hz FM Audio)
// ---------------------------------------------------------------------------

export const SSTV_WIDTH = 128;
export const SSTV_HEIGHT = 96;

export interface SstvModeSpec {
  id: SstvModeId;
  visCode: number;
  txSweepMs: number;
  channelOrder: 'RGB' | 'GBR';
  description: string;
}

export const SSTV_MODE_SPECS: Record<SstvModeId, SstvModeSpec> = {
  'Robot 36': {
    id: 'Robot 36',
    visCode: 8,
    txSweepMs: 2600,
    channelOrder: 'RGB',
    description: 'Fast HF DX color standard (VIS 08)',
  },
  'Martin M1': {
    id: 'Martin M1',
    visCode: 44,
    txSweepMs: 3600,
    channelOrder: 'GBR',
    description: 'European crisp RGB scan standard (VIS 44)',
  },
  'Scottie S1': {
    id: 'Scottie S1',
    visCode: 60,
    txSweepMs: 3800,
    channelOrder: 'GBR',
    description: 'North American high-contrast RGB (VIS 60)',
  },
  'PD 50': {
    id: 'PD 50',
    visCode: 93,
    txSweepMs: 3200,
    channelOrder: 'RGB',
    description: 'Wide-dynamic-range dual-line PD mode (VIS 93)',
  },
};

export function getStandardSstvFrequency(bandId: BandId): number {
  const map: Record<BandId, number> = {
    '10m': 28_680_000,
    '12m': 24_975_000,
    '15m': 21_340_000,
    '17m': 18_160_000,
    '20m': 14_230_000,
    '30m': 10_132_000,
    '40m': 7_171_000,
    '60m': 5_371_500,
    '80m': 3_845_000,
    '160m': 1_900_000,
  };
  return map[bandId] ?? getBandSpec(bandId).defaultHz;
}

export function luminanceToSstvFreqHz(val0to255: number): number {
  const clamped = Math.max(0, Math.min(255, val0to255));
  return Math.round(1500 + (clamped / 255) * 800); // 1500 Hz black -> 2300 Hz white
}

export function sstvFreqHzToLuminance(freqHz: number): number {
  const norm = Math.max(0, Math.min(1, (freqHz - 1500) / 800));
  return Math.round(norm * 255);
}

/**
 * Generates an RGB Uint8Array (width * height * 3) SSTV test card with QSL themes.
 */
export function generateSstvTestPattern(
  style: 'bars' | 'cq' | 'grid' | 'horizon',
  width = SSTV_WIDTH,
  height = SSTV_HEIGHT
): Uint8Array {
  const buf = new Uint8Array(width * height * 3);
  const barColors: Array<[number, number, number]> = [
    [225, 225, 225],
    [235, 210, 45],
    [45, 215, 225],
    [55, 215, 85],
    [215, 65, 215],
    [225, 55, 55],
    [45, 95, 235],
  ];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      let r = 12;
      let g = 24;
      let b = 40;

      if (style === 'bars') {
        if (y < height * 0.65) {
          const barIdx = Math.min(barColors.length - 1, Math.floor((x / width) * barColors.length));
          [r, g, b] = barColors[barIdx];
        } else {
          const ramp = Math.round((x / Math.max(1, width - 1)) * 255);
          r = ramp;
          g = Math.round(ramp * 0.85);
          b = 255 - Math.round(ramp * 0.35);
        }
      } else if (style === 'cq') {
        const border = x < 3 || x >= width - 3 || y < 3 || y >= height - 3;
        if (border) {
          [r, g, b] = [56, 189, 248];
        } else if (y < Math.round(height * 0.24)) {
          [r, g, b] = [14, 116, 144];
        } else if (y > Math.round(height * 0.78)) {
          [r, g, b] = [217, 119, 6];
        } else {
          const dx = x - width / 2;
          const dy = y - height / 2;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < Math.min(width, height) * 0.2) {
            [r, g, b] = [16, 185, 129];
          } else {
            [r, g, b] = [15, 28, 46];
          }
        }
      } else if (style === 'horizon') {
        // Golden DX sunset over dark ocean + radio ionosphere arcs
        const horizonY = Math.round(height * 0.58);
        const dx = x - width / 2;
        const dy = y - horizonY;
        const sunDist = Math.sqrt(dx * dx + dy * dy);
        if (y < horizonY) {
          if (sunDist < height * 0.22) {
            [r, g, b] = [251, 191, 36];
          } else {
            const t = y / horizonY;
            r = Math.round(14 + t * 180);
            g = Math.round(28 + t * 65);
            b = Math.round(85 - t * 40);
          }
        } else {
          const shimmer = Math.abs(dx) < Math.max(4, (height - y) * 0.45) && (y + x) % 3 === 0;
          [r, g, b] = shimmer ? [245, 158, 11] : [10, 32, 62];
        }
      } else {
        // Azimuth test reticle
        const dx = x - width / 2;
        const dy = y - height / 2;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const onCircle = Math.abs(dist - Math.min(width, height) * 0.34) < 1.3 || Math.abs(dist - Math.min(width, height) * 0.17) < 1.1;
        const onCross = Math.abs(dx) < 1 || Math.abs(dy) < 1;
        if (onCircle) {
          [r, g, b] = [56, 189, 248];
        } else if (onCross) {
          [r, g, b] = [245, 158, 11];
        } else {
          [r, g, b] = [10, 22, 36];
        }
      }

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
    }
  }
  return buf;
}

/**
 * Synthesizes authentic SSTV audio (1900/1200 Hz VIS header + 1200 Hz line sync + 1500..2300 Hz RGB scanlines).
 */
export function synthesizeSstvAudioPcm(
  rgb: Uint8Array,
  width = SSTV_WIDTH,
  height = SSTV_HEIGHT,
  sstvMode: SstvModeId = 'Robot 36',
  sampleRate = 24000,
  samplesPerPixel = 5
): Float32Array {
  const spec = SSTV_MODE_SPECS[sstvMode] ?? SSTV_MODE_SPECS['Robot 36'];
  const visBitSamples = Math.round(sampleRate * 0.014); // 14ms per VIS bit
  const leaderSamples = Math.round(sampleRate * 0.075);
  const breakSamples = Math.round(sampleRate * 0.012);
  const syncSamples = Math.round(sampleRate * 0.0025); // 60 samples at 24 kHz
  const porchSamples = Math.round(sampleRate * 0.0005); // 12 samples
  const visSamples = leaderSamples * 2 + breakSamples + visBitSamples * 10 + syncSamples; // includes 1500 Hz post-VIS gap

  const lineSamples = syncSamples + porchSamples + width * 3 * samplesPerPixel;
  const totalSamples = visSamples + height * lineSamples;

  const out = new Float32Array(totalSamples);
  let phase = 0;
  let cursor = 0;

  const emitTone = (freqHz: number, count: number) => {
    const inc = (2 * Math.PI * freqHz) / sampleRate;
    for (let i = 0; i < count && cursor < out.length; i++) {
      phase += inc;
      if (phase > Math.PI * 2) phase -= Math.PI * 2;
      out[cursor++] = Math.sin(phase) * 0.68;
    }
  };

  // Calibration Leader + VIS Code
  emitTone(1900, leaderSamples);
  emitTone(1200, breakSamples);
  emitTone(1900, leaderSamples);
  emitTone(1200, visBitSamples); // VIS start bit
  let parity = 0;
  for (let b = 0; b < 7; b++) {
    const bit = (spec.visCode >> b) & 1;
    parity ^= bit;
    emitTone(bit === 1 ? 1100 : 1300, visBitSamples);
  }
  emitTone(parity === 1 ? 1100 : 1300, visBitSamples);
  emitTone(1200, visBitSamples); // VIS stop bit
  emitTone(1500, syncSamples); // Post-VIS porch separating VIS stop from Line 0 sync

  // RGB Scanlines
  const order = spec.channelOrder === 'GBR' ? [1, 2, 0] : [0, 1, 2];
  for (let y = 0; y < height; y++) {
    emitTone(1200, syncSamples);
    emitTone(1500, porchSamples);
    for (const ch of order) {
      for (let x = 0; x < width; x++) {
        const val = rgb[(y * width + x) * 3 + ch] ?? 0;
        emitTone(luminanceToSstvFreqHz(val), samplesPerPixel);
      }
    }
  }

  return out;
}

/**
 * Synthesizes exact-pitch (playbackRate = 1.0) authentic SSTV transmit audio for Robot 36,
 * Martin M1, Scottie S1, and PD 50:
 * - True 910 ms VIS header: 300 ms 1900 Hz leader, 10 ms 1200 Hz break, 300 ms 1900 Hz leader,
 *   30 ms 1200 Hz start, 7x30 ms LSB-first VIS code (1100 Hz = 1, 1300 Hz = 0), 30 ms even parity,
 *   30 ms 1200 Hz stop bit.
 * - Authentic mode-specific scanline structures (Robot 36 Y/Cr/Cb + 1500/2300 Hz separators + 1900 Hz porch,
 *   Martin M1 G-B-R + 4.862 ms 1200 Hz sync + 1500 Hz sep, Scottie S1 mid-line 9 ms 1200 Hz sync,
 *   PD 50 20 ms 1200 Hz sync + Y0/R-Y/B-Y/Y1) strictly within 1100..2300 Hz with ZERO pitch shifting.
 */
export function synthesizeSstvTxAudioPcm(
  rgb: Uint8Array,
  width = SSTV_WIDTH,
  height = SSTV_HEIGHT,
  sstvMode: SstvModeId = 'Robot 36',
  targetDurationMs = 3600,
  sampleRate = 24000
): Float32Array {
  const spec = SSTV_MODE_SPECS[sstvMode] ?? SSTV_MODE_SPECS['Robot 36'];
  const msToSamples = (ms: number) => Math.max(1, Math.round((ms / 1000) * sampleRate));

  // Standard 910 ms SSTV VIS calibration header
  const leader300 = msToSamples(300);
  const break10 = msToSamples(10);
  const visBit30 = msToSamples(30);
  const visTotalSamples = leader300 + break10 + leader300 + visBit30 * 10; // exact 910 ms

  const safeTargetMs = Math.max(1400, targetDurationMs);
  const targetTotalSamples = Math.max(visTotalSamples + msToSamples(500), msToSamples(safeTargetMs));
  const remainingSamples = targetTotalSamples - visTotalSamples;

  const out = new Float32Array(targetTotalSamples);
  let phase = 0;
  let cursor = 0;
  const twoPiOverFs = (2 * Math.PI) / sampleRate;

  const emitTone = (freqHz: number, count: number) => {
    const inc = twoPiOverFs * freqHz;
    for (let i = 0; i < count && cursor < out.length; i++) {
      phase += inc;
      if (phase > Math.PI * 2) phase -= Math.PI * 2;
      out[cursor++] = Math.sin(phase) * 0.68;
    }
  };

  const emitScanRow = (sampleCount: number, sampleValAtCol: (x: number) => number) => {
    if (sampleCount <= 0 || width <= 0) return;
    for (let i = 0; i < sampleCount && cursor < out.length; i++) {
      const x = Math.min(width - 1, Math.floor((i * width) / sampleCount));
      const freqHz = luminanceToSstvFreqHz(sampleValAtCol(x));
      phase += twoPiOverFs * freqHz;
      if (phase > Math.PI * 2) phase -= Math.PI * 2;
      out[cursor++] = Math.sin(phase) * 0.68;
    }
  };

  const rgbToY = (r: number, g: number, b: number) =>
    Math.max(0, Math.min(255, Math.round(16 + (65.738 * r + 129.057 * g + 25.064 * b) / 256)));
  const rgbToCr = (r: number, g: number, b: number) =>
    Math.max(0, Math.min(255, Math.round(128 + (112.439 * r - 94.154 * g - 18.285 * b) / 256)));
  const rgbToCb = (r: number, g: number, b: number) =>
    Math.max(0, Math.min(255, Math.round(128 + (-37.945 * r - 74.494 * g + 112.439 * b) / 256)));

  const getRgb = (y: number, x: number): [number, number, number] => {
    const cy = Math.max(0, Math.min(height - 1, y));
    const cx = Math.max(0, Math.min(width - 1, x));
    const idx = (cy * width + cx) * 3;
    return [rgb[idx] ?? 0, rgb[idx + 1] ?? 0, rgb[idx + 2] ?? 0];
  };

  // 1. Exact 910 ms VIS Calibration Header (1900 / 1200 / 1100 / 1300 Hz)
  emitTone(1900, leader300);
  emitTone(1200, break10);
  emitTone(1900, leader300);
  emitTone(1200, visBit30); // VIS start bit
  let parity = 0;
  for (let b = 0; b < 7; b++) {
    const bit = (spec.visCode >> b) & 1;
    parity ^= bit;
    emitTone(bit === 1 ? 1100 : 1300, visBit30);
  }
  emitTone(parity === 1 ? 1100 : 1300, visBit30); // Even parity
  emitTone(1200, visBit30); // VIS stop bit

  // 2. Mode-specific authentic scanlines (exact 1200 / 1500 / 1900 / 1500..2300 Hz)
  if (sstvMode === 'Robot 36') {
    // True Robot 36 line is 150 ms: 9ms sync (1200), 3ms porch (1500), 88ms Y, 4.5ms sep (1500 even / 2300 odd), 1.5ms porch (1900), 44ms Cr/Cb
    const lineCount = Math.max(12, Math.min(height, Math.round((remainingSamples / sampleRate) / 0.15)));
    const lineSamples = Math.floor(remainingSamples / lineCount);
    const syncS = Math.max(msToSamples(4.5), Math.round(lineSamples * (9 / 150)));
    const porchS = Math.max(msToSamples(1.5), Math.round(lineSamples * (3 / 150)));
    const sepS = Math.max(msToSamples(2.0), Math.round(lineSamples * (4.5 / 150)));
    const chromaPorchS = Math.max(msToSamples(0.8), Math.round(lineSamples * (1.5 / 150)));
    const payloadS = Math.max(16, lineSamples - syncS - porchS - sepS - chromaPorchS);
    const yS = Math.round(payloadS * (88 / 132));
    const cS = Math.max(8, payloadS - yS);

    for (let li = 0; li < lineCount && cursor < out.length; li++) {
      const imgY = Math.min(height - 1, Math.floor((li * height) / lineCount));
      const isEven = li % 2 === 0;
      emitTone(1200, syncS);
      emitTone(1500, porchS);
      emitScanRow(yS, (x) => {
        const [r, g, b] = getRgb(imgY, x);
        return rgbToY(r, g, b);
      });
      emitTone(isEven ? 1500 : 2300, sepS);
      emitTone(1900, chromaPorchS);
      emitScanRow(cS, (x) => {
        const [r, g, b] = getRgb(imgY, x);
        return isEven ? rgbToCr(r, g, b) : rgbToCb(r, g, b);
      });
    }
  } else if (sstvMode === 'Martin M1') {
    // True Martin M1 line is 446.446 ms: 4.862ms sync (1200), 0.572ms porch (1500), G/B/R (146.432ms each) + 0.572ms 1500Hz separators
    const lineCount = Math.max(8, Math.min(height, Math.round((remainingSamples / sampleRate) / 0.22)));
    const lineSamples = Math.floor(remainingSamples / lineCount);
    const syncS = Math.max(msToSamples(4.862), Math.round(lineSamples * 0.025));
    const sepS = Math.max(msToSamples(0.6), Math.round(lineSamples * 0.006));
    const chanS = Math.max(12, Math.floor((lineSamples - syncS - sepS * 4) / 3));

    for (let li = 0; li < lineCount && cursor < out.length; li++) {
      const imgY = Math.min(height - 1, Math.floor((li * height) / lineCount));
      emitTone(1200, syncS);
      emitTone(1500, sepS);
      emitScanRow(chanS, (x) => getRgb(imgY, x)[1]); // Green
      emitTone(1500, sepS);
      emitScanRow(chanS, (x) => getRgb(imgY, x)[2]); // Blue
      emitTone(1500, sepS);
      emitScanRow(chanS, (x) => getRgb(imgY, x)[0]); // Red
      emitTone(1500, sepS);
    }
  } else if (sstvMode === 'Scottie S1') {
    // True Scottie S1: initial 9ms 1200Hz sync, then per line: 1.5ms sep (1500), G, 1.5ms sep, B, 9ms mid-line sync (1200), 1.5ms porch (1500), R
    const startSyncS = msToSamples(9.0);
    emitTone(1200, startSyncS);
    const avail = Math.max(1, remainingSamples - startSyncS);
    const lineCount = Math.max(8, Math.min(height, Math.round((avail / sampleRate) / 0.22)));
    const lineSamples = Math.floor(avail / lineCount);
    const syncS = Math.max(msToSamples(9.0), Math.round(lineSamples * 0.04));
    const sepS = Math.max(msToSamples(1.5), Math.round(lineSamples * 0.008));
    const chanS = Math.max(12, Math.floor((lineSamples - syncS - sepS * 3) / 3));

    for (let li = 0; li < lineCount && cursor < out.length; li++) {
      const imgY = Math.min(height - 1, Math.floor((li * height) / lineCount));
      emitTone(1500, sepS);
      emitScanRow(chanS, (x) => getRgb(imgY, x)[1]); // Green
      emitTone(1500, sepS);
      emitScanRow(chanS, (x) => getRgb(imgY, x)[2]); // Blue
      emitTone(1200, syncS); // Characteristic Scottie mid-line sync pulse
      emitTone(1500, sepS);
      emitScanRow(chanS, (x) => getRgb(imgY, x)[0]); // Red
    }
  } else {
    // PD 50: 20ms 1200Hz sync, 2.08ms 1500Hz porch, then 4 equal scans: Y0, R-Y avg, B-Y avg, Y1
    const pairCount = Math.max(6, Math.min(Math.floor(height / 2), Math.round((remainingSamples / sampleRate) / 0.30)));
    const pairSamples = Math.floor(remainingSamples / pairCount);
    const syncS = Math.max(msToSamples(20.0), Math.round(pairSamples * 0.06));
    const porchS = Math.max(msToSamples(2.08), Math.round(pairSamples * 0.008));
    const segS = Math.max(12, Math.floor((pairSamples - syncS - porchS) / 4));

    for (let pi = 0; pi < pairCount && cursor < out.length; pi++) {
      const y0 = Math.min(height - 1, Math.floor((pi * 2 * height) / (pairCount * 2)));
      const y1 = Math.min(height - 1, y0 + 1);
      emitTone(1200, syncS);
      emitTone(1500, porchS);
      emitScanRow(segS, (x) => {
        const [r, g, b] = getRgb(y0, x);
        return rgbToY(r, g, b);
      });
      emitScanRow(segS, (x) => {
        const [r0, g0, b0] = getRgb(y0, x);
        const [r1, g1, b1] = getRgb(y1, x);
        return Math.round((rgbToCr(r0, g0, b0) + rgbToCr(r1, g1, b1)) / 2);
      });
      emitScanRow(segS, (x) => {
        const [r0, g0, b0] = getRgb(y0, x);
        const [r1, g1, b1] = getRgb(y1, x);
        return Math.round((rgbToCb(r0, g0, b0) + rgbToCb(r1, g1, b1)) / 2);
      });
      emitScanRow(segS, (x) => {
        const [r, g, b] = getRgb(y1, x);
        return rgbToY(r, g, b);
      });
    }
  }

  // Smooth 5 ms raised-cosine onset and release to avoid clicks
  const usedLen = cursor;
  const ramp = Math.min(msToSamples(5), Math.floor(usedLen / 4));
  for (let i = 0; i < ramp; i++) {
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, ramp)));
    out[i] *= w;
    out[usedLen - 1 - i] *= w;
  }

  return usedLen < out.length ? out.subarray(0, usedLen) : out;
}

/**
 * Estimates instantaneous sinusoid frequency in Hz over [start, start + len) using the exact 3-tap cosine identity.
 */
function estimateToneFreqHz(samples: Float32Array, start: number, len: number, sampleRate: number): number {
  let num = 0;
  let den = 0;
  const from = Math.max(1, start);
  const to = Math.min(samples.length - 1, start + len);
  for (let n = from; n < to; n++) {
    const x = samples[n];
    num += (samples[n + 1] + samples[n - 1]) * x;
    den += 2 * x * x;
  }
  if (den < 1e-7) return 1500;
  const cosW = Math.max(-1, Math.min(1, num / den));
  const w = Math.acos(cosW);
  return (w / (2 * Math.PI)) * sampleRate;
}

/**
 * Real SSTV FM Audio Scanline Demodulator: locates VIS stop & 1200 Hz horizontal sync pulses
 * and reconstructs RGB image pixels from 1500..2300 Hz audio tones.
 */
export function demodulateSstvAudioToRgb(
  samples: Float32Array,
  width = SSTV_WIDTH,
  height = SSTV_HEIGHT,
  sstvMode: SstvModeId = 'Robot 36',
  sampleRate = 24000,
  samplesPerPixel = 5
): { rgb: Uint8Array; syncLockCount: number; visDetected: boolean } {
  const spec = SSTV_MODE_SPECS[sstvMode] ?? SSTV_MODE_SPECS['Robot 36'];
  const rgb = new Uint8Array(width * height * 3);
  const syncSamples = Math.round(sampleRate * 0.0025);
  const porchSamples = Math.round(sampleRate * 0.0005);
  const lineSamples = syncSamples + porchSamples + width * 3 * samplesPerPixel;

  const visBitSamples = Math.round(sampleRate * 0.014);
  const leaderSamples = Math.round(sampleRate * 0.075);
  const breakSamples = Math.round(sampleRate * 0.012);
  const expectedVisEnd = leaderSamples * 2 + breakSamples + visBitSamples * 10 + syncSamples;

  // Verify VIS calibration tone around start of buffer
  const leaderFreq = estimateToneFreqHz(samples, Math.round(leaderSamples * 0.2), Math.round(leaderSamples * 0.6), sampleRate);
  const visDetected = leaderFreq > 1750 && leaderFreq < 2050;

  // Locate first horizontal 1200 Hz sync falling edge around expectedVisEnd
  const findSyncEdgeNear = (approxIdx: number, radius: number): number => {
    const lo = Math.max(8, approxIdx - radius);
    const hi = Math.min(samples.length - syncSamples, approxIdx + radius);
    for (let p = lo; p <= hi; p++) {
      const preFreq = estimateToneFreqHz(samples, p - 6, 4, sampleRate);
      const edgeFreq = estimateToneFreqHz(samples, p, 4, sampleRate);
      const postFreq = estimateToneFreqHz(samples, p + 1, 8, sampleRate);
      if (preFreq >= 1450 && edgeFreq <= 1280 && postFreq <= 1220) {
        return p;
      }
    }
    return approxIdx;
  };

  let lineStart = findSyncEdgeNear(expectedVisEnd, 20);

  const order = spec.channelOrder === 'GBR' ? [1, 2, 0] : [0, 1, 2];
  let syncLockCount = 0;

  for (let y = 0; y < height; y++) {
    if (lineStart + syncSamples + porchSamples >= samples.length) break;

    const syncFreq = estimateToneFreqHz(samples, lineStart + 6, Math.max(8, syncSamples - 12), sampleRate);
    if (syncFreq >= 1050 && syncFreq <= 1350) {
      syncLockCount += 1;
    }

    let pixCursor = lineStart + syncSamples + porchSamples;
    for (const ch of order) {
      for (let x = 0; x < width; x++) {
        // Measure strictly centered interior samples so +/-1 sample sync jitter never bleeds into neighbors
        const innerStart = samplesPerPixel >= 5 ? pixCursor + 2 : pixCursor + 1;
        const innerLen = Math.max(2, samplesPerPixel - 3);
        const freq = estimateToneFreqHz(samples, innerStart, innerLen, sampleRate);
        rgb[(y * width + x) * 3 + ch] = sstvFreqHzToLuminance(freq);
        pixCursor += samplesPerPixel;
      }
    }

    // Track next horizontal sync pulse with PLL edge lock
    lineStart = findSyncEdgeNear(lineStart + lineSamples, 12);
  }

  return { rgb, syncLockCount, visDetected };
}

export function encodeRgbToBase64(rgb: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < rgb.byteLength; i++) {
    binary += String.fromCharCode(rgb[i]);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(rgb).toString('base64');
}

export function decodeBase64ToRgb(b64: string, expectedLen: number): Uint8Array {
  let bytes: Uint8Array;
  if (typeof atob === 'function') {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else {
    bytes = new Uint8Array(Buffer.from(b64, 'base64'));
  }
  if (bytes.length === expectedLen) return bytes;
  const out = new Uint8Array(expectedLen);
  out.set(bytes.subarray(0, expectedLen));
  return out;
}

export function estimateCountryAndQth(): { countryCode: string; qth: QthLocation } {
  const tz = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '';
  const code = detectCountryFromTimeZone(tz || '');
  const spec = getHrCountrySpec(code);
  return {
    countryCode: spec.code,
    qth: {
      lat: spec.defaultQth.lat,
      lon: spec.defaultQth.lon,
      grid: spec.defaultQth.grid || maidenheadFromLatLon(spec.defaultQth.lat, spec.defaultQth.lon),
    },
  };
}

// ---------------------------------------------------------------------------
// 4B. BPSK31 (PSK31) Varicode Encoder & Raised-Cosine Phase-Reversal Modulator
// ---------------------------------------------------------------------------

export const PSK31_CARRIER_HZ = 1000;
export const PSK31_BAUD = 31.25; // Exact G3PLX PSK31 symbol rate (32.0 ms per bit)

// Authentic G3PLX PSK31 Varicode bitstrings for ASCII 32..126 (never contain '00')
const PSK31_VARICODE_TABLE: Record<string, string> = {
  ' ': '1',
  'e': '11', 't': '101', 'o': '111', 'a': '1011', 'n': '1101', 'i': '1111',
  's': '10111', 'r': '10101', 'h': '101011', 'l': '11011', 'd': '101101',
  'c': '1010111', 'u': '110111', 'm': '111011', 'f': '111101', 'p': '111111',
  'g': '1011011', 'w': '1101011', 'y': '1011101', 'b': '1011111', 'v': '1101101',
  'k': '10111111', 'x': '11011111', 'j': '111101011', 'q': '111011101', 'z': '111010101',
  'E': '1110111', 'T': '11011011', 'A': '1111101', 'O': '11101011', 'I': '1111111',
  'N': '1111011', 'S': '11101101', 'R': '11111011', 'H': '10101011', 'L': '11010111',
  'D': '10110111', 'C': '10101101', 'U': '10111101', 'M': '10111011', 'F': '11011101',
  'P': '11111101', 'G': '10101111', 'W': '101010111', 'Y': '101101101', 'B': '10110101',
  'V': '110110101', 'K': '101111011', 'X': '101110101', 'J': '111101101', 'Q': '111011111',
  'Z': '1010101011',
  '0': '101101111', '1': '101111011', '2': '111011011', '3': '101111111', '4': '101110111',
  '5': '101011011', '6': '101101011', '7': '110101101', '8': '110101011', '9': '110110111',
  '.': '101011111', ',': '111010111', '/': '110101111', '-': '110101', '+': '11101111',
  '?': '1010101111', '!': '111111111', '=': '1010101', '\r': '11111', '\n': '11101',
};

/**
 * Encodes text into a PSK31 Varicode bit array with idle '0' preamble/postamble
 * (producing the signature 31.25 Hz dual-sideband PSK31 idle tone) and '00' char delimiters.
 */
export function encodePsk31VaricodeBits(text: string, preambleBits = 24, postambleBits = 16): number[] {
  const bits: number[] = [];
  for (let i = 0; i < preambleBits; i++) bits.push(0);

  const clean = text.replace(/[^\x20-\x7E\r\n]/g, ' ');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const code = PSK31_VARICODE_TABLE[ch] ?? PSK31_VARICODE_TABLE[ch.toLowerCase()] ?? '1';
    for (let j = 0; j < code.length; j++) {
      bits.push(code[j] === '1' ? 1 : 0);
    }
    bits.push(0, 0); // Mandatory Varicode character delimiter
  }

  for (let i = 0; i < postambleBits; i++) bits.push(0);
  return bits;
}

export function psk31DurationMs(text: string, preambleBits = 24, postambleBits = 16): number {
  const bits = encodePsk31VaricodeBits(text, preambleBits, postambleBits);
  return Math.round((bits.length / PSK31_BAUD) * 1000);
}

/**
 * Synthesizes authentic BPSK31 baseband audio PCM at 1000 Hz carrier and 31.25 baud:
 * - Bit '1': steady carrier phase (no reversal)
 * - Bit '0': 180-degree phase reversal shaped by a raised-cosine envelope cos(pi * u),
 *   creating smooth zero-crossing amplitude modulation with ~31.25 Hz spectral width.
 * Always play back at playbackRate = 1.0.
 */
export function synthesizePsk31AudioPcm(
  text: string,
  carrierHz = PSK31_CARRIER_HZ,
  sampleRate = 24000,
  preambleBits = 24,
  postambleBits = 16
): Float32Array {
  const bits = encodePsk31VaricodeBits(text, preambleBits, postambleBits);
  const clampedCarrierHz = Math.max(300, Math.min(2800, Number.isFinite(carrierHz) ? carrierHz : PSK31_CARRIER_HZ));
  const samplesPerBit = Math.round(sampleRate / PSK31_BAUD); // 768 samples at 24 kHz (exact 32.0 ms)
  const totalSamples = bits.length * samplesPerBit;
  const out = new Float32Array(totalSamples);

  const twoPiOverFs = (2 * Math.PI) / sampleRate;
  let phase = 0;
  let polarity = 1;
  let cursor = 0;

  for (let b = 0; b < bits.length; b++) {
    const bit = bits[b];
    if (bit === 1) {
      // Steady carrier, no phase reversal
      for (let i = 0; i < samplesPerBit && cursor < totalSamples; i++) {
        out[cursor++] = polarity * Math.sin(phase) * 0.72;
        phase += twoPiOverFs * clampedCarrierHz;
        if (phase > Math.PI * 2) phase -= Math.PI * 2;
      }
    } else {
      // Raised-cosine 180-degree phase reversal: envelope goes +1 -> 0 -> -1 smoothly
      const startPol = polarity;
      for (let i = 0; i < samplesPerBit && cursor < totalSamples; i++) {
        const env = Math.cos((Math.PI * (i + 0.5)) / samplesPerBit);
        out[cursor++] = startPol * env * Math.sin(phase) * 0.72;
        phase += twoPiOverFs * clampedCarrierHz;
        if (phase > Math.PI * 2) phase -= Math.PI * 2;
      }
      polarity = -polarity;
    }
  }

  // Smooth 16 ms raised-cosine onset and release
  const ramp = Math.min(Math.round(sampleRate * 0.016), Math.floor(totalSamples / 4));
  for (let i = 0; i < ramp; i++) {
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, ramp)));
    out[i] *= w;
    out[totalSamples - 1 - i] *= w;
  }

  return out;
}

export interface TxToneProfile {
  hasTone: boolean;
  modeLabel: 'CW' | 'RTTY' | 'JTTY' | 'SSTV' | 'FT8' | 'DIGITAL' | 'NONE';
  baseFreqHz: number;
  secondaryFreqHz?: number;
}

export function getTxToneProfile(
  mode: string,
  rttyConfig: Partial<RttyCodecConfig> = {},
  ft8BaseFreqHz = 1250,
  jttyConfig: Partial<JttyCodecConfig> = {}
): TxToneProfile {
  if (mode === 'CW') {
    return { hasTone: true, modeLabel: 'CW', baseFreqHz: 720 };
  }
  if (mode === 'RTTY') {
    const { markHz, spaceHz } = getRttyMarkSpaceFreqs(rttyConfig);
    return { hasTone: true, modeLabel: 'RTTY', baseFreqHz: markHz, secondaryFreqHz: spaceHz };
  }
  if (mode === 'JTTY') {
    const { markHz, spaceHz } = getJttyMarkSpaceFreqs(jttyConfig);
    return { hasTone: true, modeLabel: 'JTTY', baseFreqHz: markHz, secondaryFreqHz: spaceHz };
  }
  if (mode === 'SSTV') {
    return { hasTone: true, modeLabel: 'SSTV', baseFreqHz: 1900, secondaryFreqHz: 1200 };
  }
  if (mode === 'FT8') {
    return { hasTone: true, modeLabel: 'FT8', baseFreqHz: ft8BaseFreqHz, secondaryFreqHz: ft8BaseFreqHz + 43.75 };
  }
  if (mode === 'DIGITAL') {
    return {
      hasTone: true,
      modeLabel: 'DIGITAL',
      baseFreqHz: PSK31_CARRIER_HZ,
      secondaryFreqHz: PSK31_CARRIER_HZ + PSK31_BAUD,
    };
  }
  return { hasTone: false, modeLabel: 'NONE', baseFreqHz: 0 };
}

// ---------------------------------------------------------------------------
// 5. JTTY Japanese JIS 6-Unit / Latin Dual-Shift FSK Teleprinter Codec & DSP
// ---------------------------------------------------------------------------

export const DEFAULT_JTTY_CONFIG = {
  baudRate: 50 as 45.45 | 50 | 75,
  shiftHz: 170 as 170 | 425 | 850,
  markHz: 2125 as 1275 | 2125,
  kanaShift: false,
  fineOffsetHz: 0,
  reversePolarity: false,
};

export type JttyCodecConfig = typeof DEFAULT_JTTY_CONFIG;

const JTTY_ALNUM_SHIFT = 62;
const JTTY_KANA_SHIFT = 63;

const JTTY_ALNUM_CHARS =
  ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,/+-?!:=()\'\n\r@#&';
const JTTY_KANA_CHARS =
  ' アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンャュョッー・゛゜\n\r.,/+-?!';

const JTTY_DAKUTEN_DECOMP: Record<string, [string, string]> = {
  ガ: ['カ', '゛'], ギ: ['キ', '゛'], グ: ['ク', '゛'], ゲ: ['ケ', '゛'], ゴ: ['コ', '゛'],
  ザ: ['サ', '゛'], ジ: ['シ', '゛'], ズ: ['ス', '゛'], ゼ: ['セ', '゛'], ゾ: ['ソ', '゛'],
  ダ: ['タ', '゛'], ヂ: ['チ', '゛'], ヅ: ['ツ', '゛'], デ: ['テ', '゛'], ド: ['ト', '゛'],
  バ: ['ハ', '゛'], ビ: ['ヒ', '゛'], ブ: ['フ', '゛'], ベ: ['ヘ', '゛'], ボ: ['ホ', '゛'],
  パ: ['ハ', '゜'], ピ: ['ヒ', '゜'], プ: ['フ', '゜'], ペ: ['ヘ', '゜'], ポ: ['ホ', '゜'],
  ヴ: ['ウ', '゛'],
};

const JTTY_DAKUTEN_RECOMP: Record<string, string> = {};
for (const [composed, [base, mark]] of Object.entries(JTTY_DAKUTEN_DECOMP)) {
  JTTY_DAKUTEN_RECOMP[`${base}${mark}`] = composed;
}

const JTTY_ALNUM_TO_CODE: Record<string, number> = {};
const JTTY_CODE_TO_ALNUM: Record<number, string> = {};
for (let i = 0; i < JTTY_ALNUM_CHARS.length && i < 62; i++) {
  const ch = JTTY_ALNUM_CHARS[i];
  JTTY_ALNUM_TO_CODE[ch] = i;
  JTTY_CODE_TO_ALNUM[i] = ch;
}

const JTTY_KANA_TO_CODE: Record<string, number> = {};
const JTTY_CODE_TO_KANA: Record<number, string> = {};
for (let i = 0; i < JTTY_KANA_CHARS.length && i < 62; i++) {
  const ch = JTTY_KANA_CHARS[i];
  JTTY_KANA_TO_CODE[ch] = i;
  JTTY_CODE_TO_KANA[i] = ch;
}

const ROMAJI_TABLE: Array<[string, string]> = [
  ['KYA', 'キャ'], ['KYU', 'キュ'], ['KYO', 'キョ'],
  ['SHA', 'シャ'], ['SHU', 'シュ'], ['SHO', 'ショ'],
  ['CHA', 'チャ'], ['CHU', 'チュ'], ['CHO', 'チョ'],
  ['NYA', 'ニャ'], ['NYU', 'ニュ'], ['NYO', 'ニョ'],
  ['HYA', 'ヒャ'], ['HYU', 'ヒュ'], ['HYO', 'ヒョ'],
  ['MYA', 'ミャ'], ['MYU', 'ミュ'], ['MYO', 'ミョ'],
  ['RYA', 'リャ'], ['RYU', 'リュ'], ['RYO', 'リョ'],
  ['GYA', 'ギャ'], ['GYU', 'ギュ'], ['GYO', 'ギョ'],
  ['JA', 'ジャ'], ['JU', 'ジュ'], ['JO', 'ジョ'],
  ['BYA', 'ビャ'], ['BYU', 'ビュ'], ['BYO', 'ビョ'],
  ['PYA', 'ピャ'], ['PYU', 'ピュ'], ['PYO', 'ピョ'],
  ['SHI', 'シ'], ['CHI', 'チ'], ['TSU', 'ツ'],
  ['KA', 'カ'], ['KI', 'キ'], ['KU', 'ク'], ['KE', 'ケ'], ['KO', 'コ'],
  ['SA', 'サ'], ['SI', 'シ'], ['SU', 'ス'], ['SE', 'セ'], ['SO', 'ソ'],
  ['TA', 'タ'], ['TI', 'チ'], ['TU', 'ツ'], ['TE', 'テ'], ['TO', 'ト'],
  ['NA', 'ナ'], ['NI', 'ニ'], ['NU', 'ヌ'], ['NE', 'ネ'], ['NO', 'ノ'],
  ['HA', 'ハ'], ['HI', 'ヒ'], ['FU', 'フ'], ['HU', 'フ'], ['HE', 'ヘ'], ['HO', 'ホ'],
  ['MA', 'マ'], ['MI', 'ミ'], ['MU', 'ム'], ['ME', 'メ'], ['MO', 'モ'],
  ['YA', 'ヤ'], ['YU', 'ユ'], ['YO', 'ヨ'],
  ['RA', 'ラ'], ['RI', 'リ'], ['RU', 'ル'], ['RE', 'レ'], ['RO', 'ロ'],
  ['WA', 'ワ'], ['WO', 'ヲ'],
  ['GA', 'ガ'], ['GI', 'ギ'], ['GU', 'グ'], ['GE', 'ゲ'], ['GO', 'ゴ'],
  ['ZA', 'ザ'], ['JI', 'ジ'], ['ZI', 'ジ'], ['ZU', 'ズ'], ['ZE', 'ゼ'], ['ZO', 'ゾ'],
  ['DA', 'ダ'], ['DI', 'ヂ'], ['DU', 'ヅ'], ['DE', 'デ'], ['DO', 'ド'],
  ['BA', 'バ'], ['BI', 'ビ'], ['BU', 'ブ'], ['BE', 'ベ'], ['BO', 'ボ'],
  ['PA', 'パ'], ['PI', 'ピ'], ['PU', 'プ'], ['PE', 'ペ'], ['PO', 'ポ'],
  ['A', 'ア'], ['I', 'イ'], ['U', 'ウ'], ['E', 'エ'], ['O', 'オ'],
  ['N', 'ン'], ['-', 'ー'],
];

function isSupportedJttyKanaChar(ch: string): boolean {
  return JTTY_KANA_TO_CODE[ch] !== undefined || JTTY_DAKUTEN_DECOMP[ch] !== undefined;
}

export function romajiToKatakana(input: string): string {
  const upper = input.toUpperCase();
  let out = '';
  let i = 0;
  while (i < upper.length) {
    let matched = false;
    for (const [rom, kana] of ROMAJI_TABLE) {
      if (rom.length > 1 && upper.startsWith(rom, i) && kana.split('').every(isSupportedJttyKanaChar)) {
        out += kana;
        i += rom.length;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    const one = ROMAJI_TABLE.find(
      ([rom, kana]) => rom.length === 1 && upper.startsWith(rom, i) && kana.split('').every(isSupportedJttyKanaChar)
    );
    if (one) {
      // Allow explicit NN -> ン at end/before consonants, while preserving N + N[vowel] (e.g. KONNICHIWA -> コンニチワ)
      const nextAfterNn = upper[i + 2];
      if (upper.startsWith('NN', i) && (!nextAfterNn || !'AIUEOY'.includes(nextAfterNn))) {
        out += 'ン';
        i += 2;
      } else {
        out += one[1];
        i += 1;
      }
    } else {
      out += upper[i];
      i += 1;
    }
  }
  return out;
}

export function sanitizeJttyText(text: string, maxLen = 160): string {
  // Convert Hiragana (U+3041..U+3096) to Katakana (U+30A1..U+30F6) automatically
  let normalized = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x3041 && code <= 0x3096) {
      normalized += String.fromCharCode(code + 0x60);
    } else {
      normalized += text[i];
    }
  }
  const upper = normalized.toUpperCase();
  let out = '';
  for (let i = 0; i < upper.length && out.length < maxLen; i++) {
    const ch = upper[i];
    if (JTTY_ALNUM_TO_CODE[ch] !== undefined || isSupportedJttyKanaChar(ch)) {
      out += ch;
    }
  }
  return out;
}

export function getStandardJttyFrequency(bandId: BandId): number {
  const map: Record<BandId, number> = {
    '10m': 28_088_000,
    '12m': 24_924_000,
    '15m': 21_088_000,
    '17m': 18_106_000,
    '20m': 14_088_000,
    '30m': 10_144_000,
    '40m': 7_048_000,
    '60m': 5_368_000,
    '80m': 3_588_000,
    '160m': 1_842_000,
  };
  return map[bandId] ?? getBandSpec(bandId).defaultHz;
}

export function getJttyMarkSpaceFreqs(config: Partial<JttyCodecConfig> = {}) {
  return getRttyMarkSpaceFreqs({
    baudRate: config.baudRate ?? DEFAULT_JTTY_CONFIG.baudRate,
    shiftHz: config.shiftHz ?? DEFAULT_JTTY_CONFIG.shiftHz,
    markHz: config.markHz ?? DEFAULT_JTTY_CONFIG.markHz,
    fineOffsetHz: config.fineOffsetHz ?? DEFAULT_JTTY_CONFIG.fineOffsetHz,
    reversePolarity: config.reversePolarity ?? DEFAULT_JTTY_CONFIG.reversePolarity,
    uos: false,
  });
}

export function encodeJttyChars(text: string): number[] {
  const clean = sanitizeJttyText(text);
  const words: number[] = [JTTY_ALNUM_SHIFT];
  let shift: 'ALNUM' | 'KANA' = 'ALNUM';

  const pushKanaChar = (kana: string) => {
    const code = JTTY_KANA_TO_CODE[kana];
    if (code === undefined) return;
    if (shift !== 'KANA') {
      words.push(JTTY_KANA_SHIFT);
      shift = 'KANA';
    }
    words.push(code);
  };

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === ' ') {
      words.push(0);
      continue;
    }
    const decomp = JTTY_DAKUTEN_DECOMP[ch];
    if (decomp) {
      pushKanaChar(decomp[0]);
      pushKanaChar(decomp[1]);
    } else if (JTTY_KANA_TO_CODE[ch] !== undefined) {
      pushKanaChar(ch);
    } else if (JTTY_ALNUM_TO_CODE[ch] !== undefined) {
      if (shift !== 'ALNUM') {
        words.push(JTTY_ALNUM_SHIFT);
        shift = 'ALNUM';
      }
      words.push(JTTY_ALNUM_TO_CODE[ch]);
    }
  }
  return words;
}

export function decodeJttyChars(words: number[]): string {
  let shift: 'ALNUM' | 'KANA' = 'ALNUM';
  let out = '';
  for (const w of words) {
    const code = w & 0b111111;
    if (code === JTTY_ALNUM_SHIFT) {
      shift = 'ALNUM';
      continue;
    }
    if (code === JTTY_KANA_SHIFT) {
      shift = 'KANA';
      continue;
    }
    if (code === 0) {
      out += ' ';
      continue;
    }
    const ch = shift === 'ALNUM' ? JTTY_CODE_TO_ALNUM[code] : JTTY_CODE_TO_KANA[code];
    if (!ch) continue;
    if ((ch === '゛' || ch === '゜') && out.length > 0) {
      const combined = JTTY_DAKUTEN_RECOMP[`${out[out.length - 1]}${ch}`];
      if (combined) {
        out = out.slice(0, -1) + combined;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/**
 * Generates exact 6-unit JIS/Latin JTTY FSK timeline (start bit + 6 LSB-first data bits + 1.5 stop bits).
 */
export function jttyMarkSpaceTimeline(
  text: string,
  config: Partial<JttyCodecConfig> = {}
): RttyToneSegment[] {
  const { markHz, spaceHz, bitMs } = getJttyMarkSpaceFreqs(config);
  const words = encodeJttyChars(text);
  const segments: RttyToneSegment[] = [{ freqHz: markHz, durationMs: 110, isMark: true }];

  for (const word of words) {
    segments.push({ freqHz: spaceHz, durationMs: bitMs, isMark: false });
    for (let b = 0; b < 6; b++) {
      const bit = (word >> b) & 1;
      segments.push({
        freqHz: bit === 1 ? markHz : spaceHz,
        durationMs: bitMs,
        isMark: bit === 1,
      });
    }
    segments.push({ freqHz: markHz, durationMs: bitMs * 1.5, isMark: true });
  }
  segments.push({ freqHz: markHz, durationMs: 65, isMark: true });
  return segments;
}

export function jttyDurationMs(text: string, config: Partial<JttyCodecConfig> = {}): number {
  const segs = jttyMarkSpaceTimeline(text, config);
  let total = 0;
  for (const s of segs) total += s.durationMs;
  return Math.round(total);
}

export function synthesizeJttyAudioPcm(
  text: string,
  sampleRate = 16000,
  config: Partial<JttyCodecConfig> = {}
): Float32Array {
  const segs = jttyMarkSpaceTimeline(text, config);
  const totalSamples = segs.reduce((acc, s) => acc + Math.max(1, Math.round((s.durationMs / 1000) * sampleRate)), 0);
  const out = new Float32Array(totalSamples);

  let phase = 0;
  let offset = 0;
  for (const seg of segs) {
    const count = Math.max(1, Math.round((seg.durationMs / 1000) * sampleRate));
    const phaseInc = (2 * Math.PI * seg.freqHz) / sampleRate;
    for (let i = 0; i < count && offset < out.length; i++) {
      out[offset++] = Math.sin(phase) * 0.72;
      phase += phaseInc;
      if (phase > Math.PI * 2) phase -= Math.PI * 2;
    }
  }
  return out;
}

export function demodulateJttyPcm(
  samples: Float32Array,
  sampleRate = 16000,
  config: Partial<JttyCodecConfig> = {}
): { text: string; words: number[]; markSnrRatio: number } {
  const { markHz, spaceHz, baudRate } = getJttyMarkSpaceFreqs(config);
  const bitSamples = sampleRate / baudRate;
  const winLen = Math.max(48, Math.round(bitSamples * 0.45));

  const decisionAt = (centerIdx: number): { isMark: boolean; markPwr: number; spacePwr: number } => {
    const start = Math.max(0, Math.round(centerIdx - winLen / 2));
    const markPwr = goertzelPower(samples, start, winLen, markHz, sampleRate);
    const spacePwr = goertzelPower(samples, start, winLen, spaceHz, sampleRate);
    return { isMark: markPwr >= spacePwr, markPwr, spacePwr };
  };

  const words: number[] = [];
  const scanStep = Math.max(6, Math.round(bitSamples / 18));
  let idx = Math.round(winLen / 2);
  let prevMark = true;
  let totalRatio = 0;
  let ratioCount = 0;

  while (idx + Math.round(bitSamples * 8.2) < samples.length) {
    const d = decisionAt(idx);
    if (prevMark && !d.isMark) {
      let edge = idx;
      while (edge > winLen / 2 && !decisionAt(edge - 4).isMark) {
        edge -= 4;
      }
      const startCenter = edge + bitSamples * 0.5;
      const startDec = decisionAt(startCenter);
      if (!startDec.isMark) {
        let word = 0;
        for (let b = 0; b < 6; b++) {
          const bitCenter = edge + bitSamples * (1.5 + b);
          const bitDec = decisionAt(bitCenter);
          if (bitDec.isMark) word |= 1 << b;
          const hi = Math.max(bitDec.markPwr, bitDec.spacePwr);
          const lo = Math.max(1e-6, Math.min(bitDec.markPwr, bitDec.spacePwr));
          totalRatio += hi / lo;
          ratioCount += 1;
        }
        const stopCenter = edge + bitSamples * 7.75;
        const stopDec = decisionAt(stopCenter);
        if (stopDec.isMark) {
          words.push(word);
          idx = Math.round(edge + bitSamples * 7.8);
          prevMark = true;
          continue;
        }
      }
    }
    prevMark = d.isMark;
    idx += scanStep;
  }

  return {
    text: decodeJttyChars(words),
    words,
    markSnrRatio: ratioCount > 0 ? Number((totalRatio / ratioCount).toFixed(1)) : 1,
  };
}

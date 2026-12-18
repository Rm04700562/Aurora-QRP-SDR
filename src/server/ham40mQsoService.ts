import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { HAM_QSO_40M_BEACON } from '../radio/beacons';
import type { PropagationConditions } from '../types/radio';

export interface Ham40mDialogueTurn {
  speaker: 'Mark' | 'Elena';
  style: string;
  text: string;
}

export interface Ham40mTopicSpec {
  id: string;
  title: string;
  buildTurns: (propagation: PropagationConditions) => Ham40mDialogueTurn[];
}

export interface Ham40mQsoAudioPayload {
  band: '40m';
  frequencyHz: number;
  frequencyLabel: string;
  mode: 'LSB';
  callsign: string;
  speakers: string[];
  topicIndex: number;
  nextTopicIndex: number;
  totalTopics: number;
  topicId: string;
  topicTitle: string;
  version: string;
  updatedUtc: string;
  generatedAtMs: number;
  audioMimeType: string;
  audioBase64: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DISK_CACHE_PATH = path.resolve(__dirname, '../../.aurora-ham40m-qso-cache.json');

const MALE_STYLE =
  'Warm, friendly male amateur radio operator speaking naturally over 40 meter HF SSB phone';
const FEMALE_STYLE =
  'Clear, articulate, upbeat female amateur radio operator conversing naturally over 40 meter HF SSB phone';

export const HAM_40M_TOPICS: Ham40mTopicSpec[] = [
  {
    id: 'antennas-matching',
    title: 'HF Antennas & Feedline Matching',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo, Mark here on seven dot one eight five megahertz. Elena, you are a solid five by nine into my shack tonight! Are you still running that full-wave cubical quad on forty meters, over?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: QSL Mark, Golf Four Echo Lima November returning. <breath> Actually, |yeah| I switched over to my inverted-V half-wave dipole at twelve meters tonight to compare the takeoff angle with the quad.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Interesting! The inverted-V gives you that warm regional NVIS bounce, while the quad really shines when you want low-angle DX punch and quieter static. How is your SWR looking up here at seven one eighty-five?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Sitting right at one point two to one without even engaging the ATU! Though whenever I hop onto my portable magnetic loop, I have to retune the vacuum capacitor every twenty kilohertz. Still, nothing beats that deep broadside null for cutting out local QRM, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Roger that, Elena. A well-matched antenna and good radial ground plane are worth more than a whole rack of linear amplifiers. Back to you on forty meters.',
      },
    ],
  },
  {
    id: 'solar-propagation',
    title: 'Solar Flux, Greyline & 40m Propagation',
    buildTurns: (prop) => {
      const sfi = Math.round(prop.sfi);
      const kIdx = Math.round(prop.kIndex);
      return [
        {
          speaker: 'Elena',
          style: FEMALE_STYLE,
          text: `Elena: Golf Four Echo Lima November here with Mark on seven one eighty-five lower sideband. Did you check the solar indices before we jumped on? Solar flux is sitting around ${sfi} with a K-index of ${kIdx}!`,
        },
        {
          speaker: 'Mark',
          style: MALE_STYLE,
          text: `Mark: |yeah| I saw that on the propagation chart, Elena. Whenever the K-index stays calm like ${kIdx}, forty meters opens up right along the sunset greyline like a waveguide.`,
        },
        {
          speaker: 'Elena',
          style: FEMALE_STYLE,
          text: 'Elena: That is my favorite part of seven megahertz. <breath> During midday the sunlit D-layer absorbs the long hops so you work regional stations, and then as twilight rolls across the Atlantic the absorption drops away and DX stations pop right out of the noise.',
        },
        {
          speaker: 'Mark',
          style: MALE_STYLE,
          text: 'Mark: Exactly! And if a geomagnetic storm rolls in with aurora flutter, you can literally hear that watery warble on polar paths. Tonight the F2 layer is holding steady, so forty meters is pure magic, over.',
        },
        {
          speaker: 'Elena',
          style: FEMALE_STYLE,
          text: 'Elena: Couldn’t agree more, Mark. Always a treat riding the greyline on forty.',
      },
      ];
    },
  },
  {
    id: 'qrp-portable-pota',
    title: 'QRP Field Portable & POTA/SOTA',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Hey Elena, Kilo Two Mike Romeo Kilo back to you. Tell me about your weekend Parks on the Air activation — did you take the five-watt QRP rig up the ridge?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> Oh, it was brilliant, Mark! I packed a tiny lithium iron phosphate battery, a five-watt SDR transceiver, and tossed an end-fed half-wave wire over a pine branch with an arborist throw bag.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: That is classic portable ham radio. |mhm| How did five watts do on forty meters once you spotted yourself on the cluster?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: I logged forty-two contacts in under an hour! Out in the woods with zero neighborhood power-line noise, the noise floor dropped to S1, so even QRP stations sounded like locals, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Nothing beats a quiet portable noise floor. Makes you realize how much weak-signal DX we miss in the city!',
      },
    ],
  },
  {
    id: 'cw-morse-operating',
    title: 'CW Morse Code & Narrow Filters',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November to Kilo Two Mike Romeo Kilo. Mark, I heard you down around seven zero three zero working CW earlier today — were you using your iambic paddles or the straight key?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Good ears, Elena! I was running my dual-lever iambic paddles at twenty-two words per minute. <breath> There is something super relaxing about dialing the filter down to five hundred hertz and copying clean Morse by ear.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| And when forty meters gets crowded during a contest weekend, CW cuts right through the static where sideband starts to struggle. Any tips for operators trying to move up from fifteen to twenty-five words per minute?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Stop counting dits and dahs and listen for the whole word melody! Keep your character speed brisk with slightly wider spacing between letters, and practice head-copying callsigns every evening, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Solid advice, Mark. I will meet you down in the QRP CW sub-band tomorrow night!',
      },
    ],
  },
  {
    id: 'digital-modes-hf',
    title: 'Digital Modes: FT8, RTTY, PSK31 & SSTV',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back with Elena on forty meter phone. Have you been experimenting with any of the HF digital modes on forty lately — FT8, RTTY, or slow-scan television?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| I was decoding Robot thirty-six SSTV pictures on forty meters yesterday afternoon, and I love jumping on PSK31 when I want a real keyboard-to-keyboard ragchew without blasting full power.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: That is the beauty of modern SDR transceivers. You can watch a clean waterfall, keep your audio drive gentle so ALC stays near zero, and pull an FT8 frame out of minus twenty decibels below the noise.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <breath> And keeping the transmit audio clean is huge! Overdriving your mic or soundcard creates splatter all across the waterfall, whereas a clean thirty-watt digital signal gets copied halfway around the world, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: QSL on that, Elena. Clean signals make every band a joy to operate.',
      },
    ],
  },
  {
    id: 'dsp-filters-noise',
    title: 'SDR DSP, Filters & Fighting Urban QRN',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on seven one eighty-five. How is your receiver handling summer static crashes tonight? My noise floor picked up a couple of S-units after sunset.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: I noticed those atmospheric QRN pops too, Elena. I dialed in a touch of noise blanker for the sharp impulses, narrowed my SSB passband to two point four kilohertz, and backed the RF gain down just slightly.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Backing off the RF gain is an underrated trick on forty and eighty meters! It keeps strong adjacent stations from pumping the AGC and makes weak voices sound way smoother.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Right! And whenever a stray carrier tunes up nearby, sweeping the manual notch filter drops that heterodyne whistle right out of the audio without hurting your voice clarity, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Audio sounds armchair copy from my end, Mark. That DSP chain is dialed in nicely!',
      },
    ],
  },
  {
    id: 'emcomm-nvis-readiness',
    title: 'Emergency Comms, NVIS & Field Day',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo with Elena on forty meters. Our local club just wrapped up an emergency communications drill testing battery backup and forty-meter NVIS links across the county.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: That is awesome, Mark. <breath> Forty meters is the workhorse for regional emergency nets because a low horizontal dipole sends energy straight up and bounces it back down inside three hundred miles, skipping right over mountains.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |mhm| No repeaters, no cell towers, no internet required — just a transceiver, a wire dipole, and a charged battery. We practiced passing concise radiograms and keeping net check-ins snappy.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Field Day and regional drills really keep those skills sharp. Checking coaxial jumpers, Anderson Powerpoles, and antenna tuning ahead of time makes all the difference when the grid goes down, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Hundred percent, Elena. Prepared operators make amateur radio shine when communities need it most.',
      },
    ],
  },
  {
    id: 'dxing-pileups-logging',
    title: 'HF DXing, Split Pileups & QSL Logging',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November calling back to Mark on seven dot one eight five. Did you manage to break through the pileup for that rare island DXpedition earlier this week?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Finally got them in the log on the third try! The secret was listening carefully with split VFO A and B to figure out exactly where the DX operator was tuning up the band.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Timing your callsign right in the pocket where they just worked the last station beats calling blindly every single time. Plus spinning the beam heading straight along the great-circle path!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Definitely! Always double-check your azimuth on the azimuthal map, keep your call crisp with standard phonetics, and log the UTC time, RST report, and grid square right away, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Spoken like a true DXer, Mark! Let’s keep chatting here on forty meters — seventy-three to everyone listening along on seven one eighty-five!',
      },
    ],
  },
  {
    id: 'satellites-iss-amsat',
    title: 'Amateur Satellites, ISS Repeater & Doppler',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back on seven dot one eight five. Elena, did you catch that high-elevation International Space Station pass over the Atlantic earlier tonight?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> Yes! I stepped out into the garden with a handheld dual-band Yagi and worked three grid squares through the ISS cross-band repeater before it dipped below the eastern horizon.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Nothing matches the adrenaline of a ten-minute LEO satellite window! Were you tracking Doppler shift manually on the seventy-centimeter downlink?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Stepping down five kilohertz every couple of minutes on UHF while keeping the two-meter uplink steady. The real trick is rotating the Yagi polarization as the satellite tumbles so the signal stays full quieting, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Next pass I will listen on the linear transponders for some SSB satellite contacts. Space radio on five watts is pure magic!',
      },
    ],
  },
  {
    id: 'hf-contesting-strategy',
    title: 'HF Contesting, CQ WW & Operating Rate',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on forty meters. Are you planning a full-time effort in the upcoming CQ World Wide DX contest or just handing out multipliers?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: I am thinking single-op, low-power, all-band this year! <breath> There is nothing like finding a clean run frequency on forty meters after dark and hitting eighty QSOs an hour.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| Knowing when to stay running versus switching to search-and-pounce for rare zone multipliers is half the game. Plus keeping your exchanges crisp: five-nine and zone number, no extra chatter.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Exactly! And watching the greyline sunrise and sunset windows on forty and eighty meters lets you snag Pacific and Asian multipliers before the higher bands even wake up, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Good luck in the pileups, Mark — save a spot in your log for Golf Four Echo Lima November!',
      },
    ],
  },
  {
    id: 'homebrewing-kits-vna',
    title: 'Homebrewing, QRP Kits & NanoVNA Tuning',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo here with Elena on seven one eighty-five. What is sitting on your workbench this week — still winding toroids for that forty-meter direct-conversion kit?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> Guilty as charged! My fingertips are still sore from counting turns on those tiny T37-6 yellow toroids for the low-pass filter, but it swept flat as a pancake on the NanoVNA.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: That little pocket vector network analyzer completely transformed homebrewing. Being able to see return loss, Smith chart impedance, and filter rolloff right on the bench saves hours of guesswork.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <breath> Truly! Nothing compares to making your first on-air QSO on a transceiver you soldered together yourself, even if it only puts out three watts into a dipole, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Roger that, Elena. Let me know when you put that homebrew rig on forty — I want to be your very first contact!',
      },
    ],
  },
  {
    id: 'stealth-apartment-antennas',
    title: 'Stealth & Apartment HF Antennas',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November back to Mark on forty lower sideband. A newly licensed friend in a third-floor apartment asked me how to get on HF with strict HOA rules — what do you recommend?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| That is a super common challenge! A high-efficiency balcony magnetic loop or a thin twenty-six gauge stealth wire tossed out after dark to a tree can surprise a lot of operators.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Agreed! With a compact balcony whip or random wire, adding a decent counterpoise along the railing and a strong common-mode choke at the feedpoint keeps RF out of the shack and lowers indoor noise.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <breath> And reminding folks that any antenna on the air beats a dream tower on paper! Plenty of hams have earned DXCC from a tiny apartment balcony using patience, CW, and FT8, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Spot on, Mark. Creativity and good feedline choking go a very long way in tight spaces!',
      },
    ],
  },
  {
    id: 'grounding-lightning-rfi',
    title: 'Station Grounding, Lightning & Ferrite RFI',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo returning to Elena on forty meters. I spent Saturday morning bonding my coax entry panel and installing fresh gas-discharge lightning arrestors before summer storm season.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Smart move, Mark! Single-point grounding where your antenna entry panel bonds straight to the main electrical ground rod keeps everything at the same potential when storms roll through.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |mhm| While I was behind the desk, I also wrapped my power leads and coax jumpers through Mix 31 ferrite toroids. Knocked down a nasty switching power supply buzz on forty meters by three whole S-units!',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Mix 31 ferrites are pure gold on HF! Tracking down noisy wall warts, solar inverters, and LED dimmers with a portable AM receiver is one of the best receiver upgrades you can ever do, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Hundred percent, Elena. Cutting your local noise floor is even better than adding an amplifier!',
      },
    ],
  },
  {
    id: 'vintage-boatanchors-tubes',
    title: 'Vintage Tube Rigs & Boatanchor Restoration',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November to Mark on seven dot one eight five. Did you finally finish recapping that classic seventies hybrid tube transceiver on your shelf?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> She came back to life last night, Elena! Nothing beats the warm amber glow of vacuum tube filaments and carefully dipping the plate current and peaking the load capacitor into a dummy load.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: I love that tactile ritual! Modern SDR waterfalls are incredible for weak-signal digging, yet spinning a heavy weighted analog VFO dial on a restored boatanchor has a soul all its own.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| Just have to respect those high-voltage plate rails when troubleshooting and replace dried-out electrolytic capacitors first. That warm tube audio sounds smooth as velvet on forty meter phone, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Save a QSO for me once you put those 6146 finals on the air — I want to hear that classic audio!',
      },
    ],
  },
  {
    id: 'lowband-80m-160m-dx',
    title: '160m Top Band, 80m DX & Beverage Antennas',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo here with Elena on forty meters. Once we wrap up here, are you planning to drop down to eighty or one-sixty meters to hunt some winter low-band DX?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <breath> Definitely! Low-band operating is a totally different world — daytime D-layer absorption shuts the door completely, and then after midnight the band wakes up with deep, eerie QSB.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: And on Top Band, receive antennas are king! Even a short low-noise loop-on-ground or a directional Beverage wire out in a field pulls weak trans-Atlantic signals right out of the atmospheric static.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Folks spend all day worrying about transmit watts on eighty and one-sixty, when the real secret is hearing the DX station cleanly first. You cannot work what you cannot hear, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: True words, Elena! I will listen for your signal down near the bottom of eighty meters later tonight.',
      },
    ],
  },
  {
    id: 'sota-summits-trail-ops',
    title: 'Summits on the Air (SOTA) & Trail Portable',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on seven one eighty-five. I saw photos from your mountain hike — how was operating Summits on the Air from above the treeline?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Oh, the view was unbelievable, Elena! I lashed a lightweight six-meter carbon fiber telescopic mast to a trail post and strung up a linked dipole for twenty and forty meters in under five minutes.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| Every gram counts when you are climbing a thousand vertical meters! Did you manage any summit-to-summit contacts while the wind was howling up there?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Three summit-to-summit QSOs in a row, including one across the border on just five watts! Having zero surrounding terrain blockage makes even a simple wire radiate like a beam, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Hiking plus HF radio is the ultimate combination, Mark. Watch for my spot next weekend!',
      },
    ],
  },
  {
    id: 'maritime-aero-dxpeditions',
    title: 'Maritime Mobile Nets & Island DXpeditions',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back with Elena on forty meter phone. Have you ever checked into any of the maritime mobile service nets or chatted with sailboats crossing the open ocean?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| I copied a cruising sailboat four hundred miles off the Azores last week! Using seawater as a massive ground plane gives maritime mobile backstay antennas a killer low-angle signal across the bands.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Saltwater reflection is Mother Nature’s finest amplifier! That is why rare island DXpeditions set up their vertical phased arrays right on the beach edge facing the target continents.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <breath> Hearing a maritime net relay real weather routing and safety position reports over HF reminds you how resilient shortwave radio remains far beyond the reach of any cell tower, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Absolutely, Elena. Nothing shrinks an ocean quite like a friendly voice on forty or twenty meters!',
      },
    ],
  },
  {
    id: 'elmering-licensing-clubs',
    title: 'Elmering New Hams, Licensing & Club Nights',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November here with Mark on seven dot one eight five. Our local radio club hosted a licensing exam session last night and five brand-new operators passed on their first try!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: That is fantastic news, Elena! Getting new hams on the air for their very first HF contact — helping them get over mic fright and tune their first dipole — is one of the best parts of the hobby.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> You should have seen the smile on a teenager’s face when they worked a station across Europe on forty meters! Good Elmering keeps the bands lively and welcoming for the next generation.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| Every single one of us started out nervous the first time we keyed a microphone and called CQ. Taking a moment to slow down and welcome a new callsign makes amateur radio special, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Hear, hear, Mark! Seventy-three to all the new operators and listeners tuning across forty meters tonight!',
      },
    ],
  },
  {
    id: 'yagi-optibeam-rotors',
    title: 'Directional Yagis, OptiBeam Arrays & Rotators',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back with Elena on seven one eighty-five. Have you ever had the chance to swing a full-size forty-meter Yagi like an OptiBeam nine-three on the rotor?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> Only at our club contest station, Mark, and it felt like flipping on a spotlight! Switching from an omni wire to a multi-element forty-meter Yagi drops side QRM by twenty decibels instantly.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| What makes the trap-free interleaved designs so sweet is keeping full gain and sharp front-to-back ratio across forty, sixty, and even eighty meters without lossy coils soaking up RF.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Exactly! Rotating the heading off Europe toward South America turns an unreadable signal buried under static into S-nine armchair copy. Just remember to watch your coax loop slack when spinning through north, over!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Good reminder, Elena! Nothing wakes up a ham faster than forgetting the rotator limit stops at three hundred sixty degrees.',
      },
    ],
  },
  {
    id: 'wspr-beacons-dx-watch',
    title: 'WSPR Beacons, Reverse Beacon Network & Band Openings',
    buildTurns: (prop) => {
      const sfi = Math.round(prop.sfi);
      return [
        {
          speaker: 'Elena',
          style: FEMALE_STYLE,
          text: `Elena: Golf Four Echo Lima November returning to Mark on forty lower sideband. With solar flux around ${sfi} today, I ran a two-hundred-milliwatt WSPR beacon check to see where forty and twenty meters were actually going.`,
        },
        {
          speaker: 'Mark',
          style: MALE_STYLE,
          text: 'Mark: Oh nice! WSPR and the Reverse Beacon Network are like having propagation x-ray vision. Where did two hundred milliwatts reach from your wire?',
        },
        {
          speaker: 'Elena',
          style: FEMALE_STYLE,
          text: 'Elena: <breath> Three continents popped up on the map in under ten minutes! It is also my favorite way to do honest A/B antenna comparisons since real automated receivers report exact signal-to-noise decibels.',
        },
        {
          speaker: 'Mark',
          style: MALE_STYLE,
          text: 'Mark: |mhm| Watching live beacon spots and thermal SNR maps saves so much guesswork when higher bands like ten meters look quiet locally while wide open across the equator, over.',
        },
        {
          speaker: 'Elena',
          style: FEMALE_STYLE,
          text: 'Elena: Completely agree, Mark! Whenever a band sounds dead, dropping a quick CQ on CW or watching RBN skimmers always tells the real story.',
        },
      ];
    },
  },
  {
    id: 'qsl-cards-lotw-awards',
    title: 'QSL Cards, Logbook of the World & Operating Awards',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo here with Elena on seven dot one eight five. Do you still collect physical paper QSL cards for your shack wall, or are you mostly on Logbook of the World these days?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> Both, Mark! LoTW makes chasing DXCC and Worked All States super fast and reliable, yet there is still a special thrill when a colorful QSL envelope arrives through the bureau from a rare station.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| I keep a binder full of vintage cards with handwritten notes, custom shack artwork, and exotic postage stamps. Every card brings back the exact sound of that QSO fading through the QSB.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Checking your QSO log right after each contact — making sure UTC time, band, frequency, and four-character grid square match cleanly — ensures every confirmation clicks on the first upload, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Roger that, Elena. I will send a QSL card your way for tonight’s forty-meter contact too!',
      },
    ],
  },
  {
    id: 'shack-ergonomics-audio-chain',
    title: 'Shack Ergonomics, Mic Audio & Clean SSB Punch',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November to Mark on seven one eighty-five. Your transmit audio sounds punchy and super easy to copy tonight — did you tweak your microphone equalizer and speech compressor?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Thanks, Elena! <breath> I rolled off the muddy bass frequencies below two hundred fifty hertz, added a gentle presence lift around two point two kilohertz, and backed the speech compression down to about five percent.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| People cranking compression to the max on HF just wind up amplifying shack fan noise and keyboard clicks between words! Keeping ALC cleanly inside the sweet spot preserves crisp consonants.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: And swapping a handheld mic for a comfortable boom arm and footswitch PTT saves your wrists during long evening nets or contest marathons, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Spot on, Mark. Comfortable shack ergonomics make every hour at the VFO dial twice as enjoyable!',
      },
    ],
  },
  {
    id: 'six-meter-magic-es-tropo',
    title: '6m Magic Band, Midday Sporadic-E & Tropo Ducting',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back with Elena on forty meters. Have you kept a receiver parked up on fifty megahertz lately while working HF during late morning Sporadic-E season?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| That is why they call six meters the Magic Band! One minute the waterfall is flat noise, and five minutes later intense E-layer ionization clouds bounce signals across fifteen hundred kilometers at S9 plus!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Whenever ten and twelve meters suddenly snap open with loud short-skip signals, I spin straight up to six meters right away to catch the opening before the cloud drifts off.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: And along coastal plains during warm high-pressure inversions, VHF tropospheric ducting carries two-meter and seventy-centimeter SSB signals hundreds of miles out over the water with almost zero fading, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Always fun watching the atmosphere surprise us — whether down on forty meters or way up at VHF!',
      },
    ],
  },
  {
    id: 'band-etiquette-clean-operating',
    title: 'HF Band Etiquette, Zero-Beating & Good Operating',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on seven dot one eight five. Let us talk a moment about good HF operating etiquette — what are your golden rules before keying the mic?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Always listen first for ten or fifteen seconds, Elena! <breath> Sometimes a weaker distant station is right in the middle of a turn that we might not hear immediately until QSB brings them back up.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Asking politely if the frequency is in use before calling CQ, and zero-beating cleanly so you do not sound high-pitched or Donald-Duck off-frequency, keeps sideband conversations effortless.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Plus respecting CW and digital sub-bands, identifying clearly with your callsign every ten minutes, and giving honest signal reports instead of automatic five-nines during ragchews, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Courtesy on the airwaves is timeless, Mark. That is what makes tuning across forty meters feel like visiting an old friend’s neighborhood.',
      },
    ],
  },
  {
    id: 'baluns-coax-weatherproofing',
    title: 'Baluns, Coax Losses & Feedline Weatherproofing',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo here with Elena on forty lower sideband. Have you checked your outdoor PL-twenty-five-nine connectors and feedline balun lately after winter rain and freeze cycles?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <breath> Funny you ask, Mark! Water creeping down braided coax shield is the quietest signal killer on HF — it spikes your SWR and turns a low-loss feedline into a dummy load overnight.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |mhm| Wrapping connectors tightly with self-amalgamating butyl rubber tape, then overlapping UV-resistant vinyl tape from bottom up like shingles on a roof, keeps moisture sealed out for years.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: And putting a proper one-to-one current choke balun right at the dipole feedpoint stops coax shield radiation cold — lowering shack RFI and keeping the antenna pattern symmetrical, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Roger that! Clean coax and a solid choke balun pay dividends across every band from one-sixty up to ten meters.',
      },
    ],
  },
  {
    id: 'winlink-aprs-offgrid-data',
    title: 'Winlink HF Email, VARA & APRS Telemetry',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November back to Mark on seven one eighty-five. Have you ever sent an actual email over forty or thirty meters using Winlink and VARA HF when camping off the grid?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Yes, from a backcountry campsite with zero cell bars! My portable transceiver connected to an RMS gateway five hundred miles away on forty meters and pulled down the local mountain weather forecast.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Pairing HF Winlink with two-meter APRS position beacons gives hikers, sailors, and emergency volunteers two completely independent safety nets backed up purely by amateur radio.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Just remember to keep digital Winlink transmissions cleanly parked inside the designated data sub-bands and verify the gateway frequency is clear before firing up VARA, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: True ham radio ingenuity at work, Mark! Radio data over bare ionosphere never stops impressing me.',
      },
    ],
  },
  {
    id: 'eme-moonbounce-meteor-scatter',
    title: 'Moonbounce EME & Perseid Meteor Scatter',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo returning to Elena on forty meters. Switching gears from ionosphere to outer space for a minute — have you ever tried meteor scatter or Moonbounce EME?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| During the August Perseids meteor shower I caught short, crisp MSK144 bursts on six meters bouncing off ionized dust trails eighty kilometers up — those half-second pings sound wild!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <breath> And Moonbounce is the Mount Everest of weak-signal radio! Sending RF nearly four hundred thousand kilometers to the lunar surface and catching that faint echo two and a half seconds later takes serious patience.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Modern weak-signal protocols like Q65 actually let single-Yagi backyard stations complete real Earth-Moon-Earth QSOs with bigger EME stations these days, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Amazing how digital signal processing keeps pushing the limits of what amateur stations can pull off!',
      },
    ],
  },
  {
    id: 'sdr-panadapters-split-watch',
    title: 'SDR Waterfalls, IQ Captures & Dual-VFO Watch',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November here with Mark on seven dot one eight five. Once you get used to a live SDR waterfall panadapter, could you ever go back to tuning blind without seeing the band?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Honestly, Elena, having a visual waterfall changes everything! You spot a faint CW carrier or an emerging SSB station three seconds before someone even finishes their CQ, and click straight onto zero-beat.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Plus running dual VFO watch — keeping VFO A parked on a net or calling frequency while tuning VFO B across the band for multipliers — makes operating feel effortless.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: And noticing adjacent splatter or wide spurs on the spectrum display keeps every operator accountable for clean transmitter alignment, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Couldn’t agree more, Mark! A crisp waterfall and smooth VFO tuning knob are the heart of a modern shack.',
      },
    ],
  },
  {
    id: 'masts-guywires-tower-safety',
    title: 'Antenna Masts, Guy Lines & Safe Field Rigging',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back with Elena on forty meters. Before winter gales roll through, let us talk practical mast and wire antenna safety for backyard setups.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <breath> Top rule in my book: never put any wire or mast anywhere it could ever fall across overhead power lines — keep clear by at least twice the full height of the support.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| And for taller push-up masts, three or four non-conductive black Dacron guy ropes spaced evenly around a guying ring prevent whipping in gusts without detuning the antenna pattern like steel cable can.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Leaving a slight slack catenary in wire dipoles — or adding a small pulley counterweight — lets swaying trees move in high winds without snapping your wire or feedpoint insulator, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Smart engineering, Elena! A safe, weather-ready antenna stays up in the air making DX contacts year after year.',
      },
    ],
  },
  {
    id: 'hamfests-swap-meets-finds',
    title: 'Hamfests, Swap Meets & Classic Bench Treasures',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on seven one eighty-five. Did you make it to the regional hamfest swap meet at dawn last Saturday with a flashlight and thermos of coffee?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> You bet I did, Elena! Found a solid brass straight Morse key from the nineteen sixties, two genuine silver-mica high-voltage trimmer capacitors, and three stainless coax barrel adapters in a five-dollar parts bin.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| Half the fun of a club hamfest is digging through cardboard boxes for rare bench hardware, and the other half is finally shaking hands with operators whose voices you have known on forty meters for years!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: An eyeball QSO over donuts and schematic talk beats scrolling an online auction every time. Let us plan to meet up at the spring swap meet next season, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Count me in, Mark! Thanks for the great ragchew tonight on seven dot one eight five — seventy-three to you and everyone listening on forty meters!',
      },
    ],
  },
  {
    id: 'solar-cycle-25-26-outlook',
    title: 'Solar Cycle 25 Peak, Sunspots & CME Alerts',
    buildTurns: (prop) => {
      const sfi = Math.round(prop.sfi);
      const kIdx = Math.round(prop.kIndex);
      return [
        {
          speaker: 'Mark',
          style: MALE_STYLE,
          text: `Mark: Kilo Two Mike Romeo Kilo back on seven dot one eight five. Elena, have you been watching the latest sunspot region rotating across the eastern solar limb? Solar flux is reading ${sfi} with a K-index of ${kIdx}.`,
        },
        {
          speaker: 'Elena',
          style: FEMALE_STYLE,
          text: 'Elena: |yeah| That active sunspot group popped an M-class flare yesterday, causing a brief daytime radio blackout on the sunlit side before the higher bands roared right back to life!',
        },
        {
          speaker: 'Mark',
          style: MALE_STYLE,
          text: 'Mark: <breath> It is wild how much difference a single coronal mass ejection makes. Forty-eight hours later the geomagnetic field gets rattled, the polar auroral oval expands, and forty meters suddenly becomes the most dependable DX path on the dial.',
        },
        {
          speaker: 'Elena',
          style: FEMALE_STYLE,
          text: 'Elena: Checking NOAA space weather charts and the live DR2W SNR map every morning before firing up the transceiver saves hours of calling CQ into a closed path, over.',
        },
        {
          speaker: 'Mark',
          style: MALE_STYLE,
          text: 'Mark: Roger that, Elena. Sunspots give us ten-meter fireworks, and forty meters keeps us connected through every twist of the solar cycle.',
        },
      ];
    },
  },
  {
    id: 'beverage-k9ay-rx-loops',
    title: 'K9AY Loops, Phased Flags & Low-Noise RX',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on forty meters. Did you get that switchable K9AY receive loop wired up in the backyard for digging out weak DX on forty and eighty?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Just finished burying the relay control cable this afternoon, Elena! Switching the terminating resistor across four compass directions lets me swing a deep thirty-decibel rear null right onto city noise.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| People are always stunned when a dedicated receive antenna drops the S-meter by four S-units yet the weak DX voice suddenly jumps out crystal clear — signal-to-noise ratio is everything!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Just remember to install a fast transmit-receive sequencer and high-isolation relay so your transmit RF never blows out the receive preamp when you key the mic, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Great engineering tip, Mark! Dedicated low-noise RX antennas turn a noisy suburban lot into a DX powerhouse.',
      },
    ],
  },
  {
    id: 'magnetic-loops-vacuum-caps',
    title: 'High-Q Magnetic Loops & Vacuum Capacitors',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo here with Elena on seven one eighty-five lower sideband. You mentioned running a portable magnetic loop earlier — are you using a motorized vacuum variable capacitor for tuning?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Welded copper tubing with a tiny stepper motor turning a Russian glass vacuum capacitor! Because the loop has such razor-sharp Q, it acts like an automatic preselector right at the antenna.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <breath> And keeping conductor resistance near zero is critical on a small transmitting loop. Even a tiny fraction of an ohm in a loose joint eats half your radiated RF as heat.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: True! Plus watching out for those multi-kilovolt RF potentials across the capacitor plates — always keep people and pets well clear whenever transmitting on a compact magloop, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Smart safety reminder, Elena. Respect the high Q and a magnetic loop will punch way above its size.',
      },
    ],
  },
  {
    id: 'efhw-49-1-transformers',
    title: 'End-Fed Half-Wave Wires & 49:1 Transformers',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November back with Mark on forty meters. Why do you think the forty-to-ten meter end-fed half-wave wire has become the most popular multiband antenna in the hobby right now?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Simplicity and natural harmonic resonance, Elena! One twenty-meter-long wire fed through a 49-to-1 FT240-43 ferrite transformer resonates on forty, twenty, fifteen, and ten meters without a single trap or tuner.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> And stringing it up as a sloper from one tall tree branch takes five minutes flat! Just make sure to add a small counterpoise wire or common-mode choke a few meters down the coax.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |mhm| Putting a 100-picofarad silver-mica compensation capacitor across the primary winding flattens the SWR beautifully up on fifteen and ten meters too, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Pure antenna wizardry, Mark. Hard to beat a single stealth wire that covers four prime DX bands effortlessly!',
      },
    ],
  },
  {
    id: 'linear-amplifiers-ldmos-tubes',
    title: 'Solid-State LDMOS vs Legal-Limit Tube Amps',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo returning to Elena on seven dot one eight five. If you were adding a linear amplifier to the shack, would you pick an instant-on solid-state LDMOS amp or a classic ceramic triode tube deck?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <breath> Tough call, Mark! Solid-state LDMOS amps switch bands automatically via CAT control with zero warm-up time and silent fans — awesome during fast contest band changes.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| Yet a classic 3-500Z or 8877 tube amplifier shrugs off a brief antenna SWR spike that would trip a solid-state protection circuit in microseconds, and its clean IMD linearity is legendary.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Either way, driving an amplifier gently with clean exciter ALC keeps your passband razor-clean for neighboring stations up and down forty meters, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: QSL on that, Elena! Clean signal quality always beats raw power on the bands.',
      },
    ],
  },
  {
    id: 'sdr-direct-sampling-adc',
    title: 'Direct-Sampling SDRs, 16-Bit ADCs & Dynamic Range',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November to Mark on forty lower sideband. Remember when HF receivers needed three intermediate frequency mixers and expensive roofing crystal filters just to survive forty meters at night?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Now a direct-sampling 16-bit analog-to-digital converter digitizes the entire HF spectrum straight off the antenna bandpass filters and hands brick-wall DSP filtering to software!',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| The only thing to watch with direct-sampling SDRs is ADC overload during giant European contest evenings. Flipping in six or twelve decibels of front-end attenuation keeps the blocking dynamic range sparkling clean.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Spot on! Once your antenna band noise sits comfortably above the receiver noise floor, extra preamp gain only hurts headroom without uncovering any weaker DX, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golden rule of HF receiver gain staging, Mark — dial the preamp down on forty and eighty and let the SDR shine!',
      },
    ],
  },
  {
    id: 'js8call-keyboard-chat',
    title: 'JS8Call Weak-Signal Messaging & Relays',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back with Elena on seven one eighty-five. Have you spent much time on JS8Call down near seven zero seven eight lately?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| I love JS8Call! It takes the incredible minus-twenty-four-decibel sensitivity of FT8 modulation and turns it into free-form keyboard conversations, heartbeats, and automated message relays.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <breath> Last month I bounced a relay message through a station in Iceland to check propagation into northern Canada on just ten watts! Seeing the automatic SNR ack come back through a two-hop relay is pure magic.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: And its store-and-forward inbox lets off-grid portable operators leave text messages for friends when direct propagation has not opened yet, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Truly one of the coolest modern digital innovations in amateur radio, Elena.',
      },
    ],
  },
  {
    id: 'ares-races-skywarn-nets',
    title: 'ARES, SKYWARN Severe Weather & Hospital Nets',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on forty meters. Are you still volunteering as a net control operator for your county ARES and SKYWARN severe weather nets?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: You bet, Elena! When spring squall lines knock out commercial cellular sites, trained weather spotters and HF liaison stations pass real-time ground truth straight to emergency operations centers.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Practicing calm, disciplined directed-net procedures during sunny Sunday evening check-ins is what keeps everyone composed when real severe weather hits.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <breath> Short transmissions, clear phonetics, keeping a spare charged go-box ready with coax jumpers and headphones — that readiness culture is the heartbeat of public-service ham radio, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Hats off to every SKYWARN and ARES volunteer keeping communities connected when everything else goes dark!',
      },
    ],
  },
  {
    id: 'bota-iota-wwff-awards',
    title: 'Islands on the Air (IOTA), BOTA & Flora/Fauna',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo here with Elena on seven dot one eight five. Beyond Parks on the Air, have you ever chased Islands on the Air or World Wide Flora and Fauna stations on forty?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> Oh, IOTA chasing is addictive, Mark! Working a two-operator expedition camping on a tiny windswept Scottish Hebrides island with a battery vertical feels like traveling there by radio.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| And in Europe, Bunkers on the Air and Castles on the Air keep forty meters buzzing every single Saturday morning with lively, friendly pileups.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Outdoor award programs get operators out exploring nature, testing lightweight antennas, and handing out exciting contacts to home stations running modest dipoles, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Couldn’t agree more, Elena! Portable operating gives every band fresh energy year-round.',
      },
    ],
  },
  {
    id: 'lifepo4-solar-field-power',
    title: 'LiFePO4 Batteries, Folding Solar & Quiet MPPT',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November back to Mark on forty lower sideband. What are you using for off-grid battery power and solar charging when you operate portable for a full weekend?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: A twenty-amp-hour lithium iron phosphate pack paired with a sixty-watt folding monocrystalline solar panel! <breath> The flat thirteen-point-two-volt discharge curve keeps a hundred-watt transceiver happy all afternoon.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| Only catch with portable solar is picking an RF-quiet charge controller! Cheap PWM or unshielded MPPT chargers can paint loud hash curtains right across forty and twenty meters.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Wrapping both the panel input leads and battery output cables six turns through Mix 31 ferrite rings silences almost any solar controller right down into the quiet noise floor, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Brilliant tip, Mark! Quiet solar power means endless Field Day operating with zero generator rumble.',
      },
    ],
  },
  {
    id: 'cw-bugs-sideswipers-cooties',
    title: 'Vibroplex Bugs, Sideswipers & Vintage Keys',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo returning to Elena on forty meters. Speaking of classic Morse gear, have you ever tried sending on a mechanical Vibroplex semi-automatic bug or a cootie sideswiper key?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> I restored a nineteen-fifties chrome Vibroplex Original last winter! Learning to tame the vibrating pendulum for dits while forming smooth manual dahs gives your fist an unmistakable musical swing.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| Sliding an extra brass weight out toward the end of the damper arm slows a bug down to a comfortable eighteen words per minute so it sounds crisp and easy to copy.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: And a double-sided cootie key lets you alternate left and right strokes for every element — zero wrist fatigue and pure telegraph artistry on forty-meter CW, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Nothing matches the mechanical craftsmanship of brass, steel springs, and silver contacts on the CW sub-bands!',
      },
    ],
  },
  {
    id: 'skcc-straight-key-night',
    title: 'Straight Key Century Club & New Year SKN',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November here with Mark on seven dot one eight five. Do you jump on the bands every December thirty-first for Straight Key Night?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Wouldn’t miss it for the world, Elena! <breath> No contest pressure, no high-speed computer macros — just friendly human-paced Morse ragchews on forty and eighty meters with straight keys and bugs.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| Same vibe as the Straight Key Century Club watering holes! Everyone matches the slower operator’s speed patiently, making it the friendliest corner of HF for building CW confidence.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Hearing someone send a heartfelt holiday greeting with a seventy-year-old Navy flameproof key reminds you that ham radio is about real people behind the callsigns, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Hear, hear, Mark! I will be dusting off my brass straight key for SKN this year too.',
      },
    ],
  },
  {
    id: 'remote-hf-shack-control',
    title: 'Remote Station Control, Smart Switches & Watchdogs',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back with Elena on forty lower sideband. Have you ever operated your home HF transceiver remotely over the internet while traveling for work?',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Setting up a low-latency WebRTC audio bridge and an IP-controlled antenna switch lets me spin the VFO and rotate my beam from a hotel room hundreds of miles away!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <breath> The key to a dependable remote station is fail-safe hardware: automatic lightning disconnect relays when powered off, a hard transmit timeout timer, and remote power-supply voltage telemetry.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Exactly! Knowing that if your hotel Wi-Fi hiccups mid-sentence, the station drops straight back to receive within two seconds keeps everything completely safe and FCC-compliant, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Modern networking paired with classic HF propagation is truly the best of both worlds, Elena.',
      },
    ],
  },
  {
    id: 'am-plate-modulated-class-e',
    title: 'Classic AM Phone, Class-E Rigs & Broadcast Audio',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on seven one eighty-five. Every once in a while I tune up to the AM window on forty and seventy-five meters — have you heard that rich broadcast-quality audio?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Oh, full-carrier amplitude modulation with a studio condenser mic and a homebrew Class-E MOSFET transmitter sounds like nineteen-fifties radio theater rolling right out of the speaker!',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Switching your SDR receiver into synchronous AM detection locks onto the carrier and dramatically reduces selective fading distortion during evening skywave QSB.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Remember to dial your carrier power down to twenty-five percent of peak envelope rating on modern transceivers so positive modulation peaks stay crisp and undistorted, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Solid advice, Mark! Classic AM ragchews bring a warm vintage charm to the HF bands.',
      },
    ],
  },
  {
    id: 'nvis-regional-ragchews',
    title: 'NVIS High-Angle Skywave & Regional 40m/80m Nets',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo here with Elena on forty meters. A lot of folks think higher antennas are always better, yet for regional forty-meter nets a low dipole actually outperforms a tall tower!',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| That is Near Vertical Incidence Skywave in action! Hanging a forty-meter dipole around six to eight meters off the ground beams energy almost straight upward toward the F2 layer.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <breath> Instead of skipping right over stations two hundred kilometers away inside the skip zone, NVIS rains uniform S9 coverage across the whole region — straight over mountain valleys.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Watching the critical frequency foF2 on live ionosonde charts tells you immediately whether forty meters will support daytime NVIS or if you should drop down to sixty or eighty meters, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Matching your antenna height to your target distance is one of the smartest skills an HF operator can learn!',
      },
    ],
  },
  {
    id: 'long-path-skew-path-dx',
    title: 'Long-Path vs Short-Path DX & Greyline Skew Paths',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November back to Mark on seven dot one eight five. Have you ever swung your directional beam completely backwards — 180 degrees opposite the DX station — and heard them jump up twenty decibels?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <laugh> Long-path propagation never stops blowing my mind, Elena! Hearing a station in Australia or Southeast Asia arrive over the twenty-five-thousand-kilometer night side with a subtle hollow echo is unforgettable.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |yeah| Sometimes during disturbed geomagnetic days, even a twenty- or forty-meter signal bends forty degrees south of great-circle bearings along a sunlit skew path to dodge polar absorption.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: That is why spinning the rotator slowly across unexpected bearings when a band seems quiet often unlocks rare DX openings nobody else noticed yet, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Always trust your ears and sweep the beam, Mark — the ionosphere loves creative detours!',
      },
    ],
  },
  {
    id: 'rf-safety-exposure-checks',
    title: 'RF Safety, Exposure Evaluations & Shack Health',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo returning to Elena on forty meters. Whenever I put up a new wire or beam antenna, I run a quick RF exposure evaluation to make sure safe distance margins are met.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: |mhm| Super smart practice, Mark! Duty cycle matters hugely — intermittent SSB phone has a much lower average power density than continuous-carrier FT8, RTTY, or high-power FM.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: <breath> Keeping end-fed wire tips high out of reach, grounding antenna tuners properly, and checking for RF hot spots on microphone metal bodies keeps every operating session safe and comfortable.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Good documentation in the station binder takes ten minutes and gives total peace of mind for family members and neighbors alike, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Roger that, Elena. Safe stations are happy stations across every amateur band!',
      },
    ],
  },
  {
    id: 'transverters-microwave-vhf',
    title: 'VHF/UHF Transverters, Rain Scatter & 10 GHz',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November to Mark on seven one eighty-five. Have you ever hooked a VHF or microwave transverter to your HF rig’s twenty-eight-megahertz intermediate frequency port?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Oh yes, Elena! Pairing an HF SDR’s razor-sharp waterfall and stability with a 144-megahertz or 10-gigahertz dish transverter opens up a whole frontier of weak-signal adventure.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> Bouncing ten-gigahertz SSB signals off distant thunderstorm rain cells two hundred kilometers away — rain scatter DX — sounds like pure science fiction until you hear that raspy signal peak!',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| And keeping coax runs ultra-short by mounting the transverter and low-noise masthead amplifier right behind the dish feedhorn saves precious decibels at microwave frequencies, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: From one-sixty meters all the way to ten gigahertz, there is never a dull day in amateur radio!',
      },
    ],
  },
  {
    id: 'fox-hunting-ardf-df',
    title: 'Amateur Radio Direction Finding (ARDF) & Foxhunts',
    buildTurns: () => [
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Kilo Two Mike Romeo Kilo back with Elena on forty lower sideband. Our club organized a weekend park foxhunt — Amateur Radio Direction Finding — and even non-hams joined the treasure hunt!',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <laugh> Tape-measure Yagis, step attenuators, and hidden micro-beacons chiming out Morse code every minute! There is no better way to learn antenna nulling and multipath reflections hands-on.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |mhm| And on eighty-meter ARDF courses, handheld ferrite loopsticks produce razor-sharp figure-eight nulls that walk you straight to a hidden transmitter tucked inside a hollow log.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Those exact same direction-finding skills help hams track down stuck repeaters, accidental jammers, and noisy power-line insulators in real life too, over.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Practical radio science disguised as an outdoor scavenger hunt — hard to beat that, Elena!',
      },
    ],
  },
  {
    id: 'youth-yota-school-stations',
    title: 'Youth on the Air (YOTA), Schools & Future Hams',
    buildTurns: () => [
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Golf Four Echo Lima November returning to Mark on seven dot one eight five. Did you catch any of the Youth on the Air special-event stations lighting up forty and twenty meters this month?',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: |yeah| I worked three teenage operators running pileups like seasoned DXpedition pros! Hearing young voices light up HF nets and space-station school contacts brings so much optimism to the hobby.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: <breath> When students realize they can solder a simple kit, bounce a signal off the ionosphere, or decode live weather satellite imagery with zero cell network, STEM suddenly comes alive.',
      },
      {
        speaker: 'Mark',
        style: MALE_STYLE,
        text: 'Mark: Mentoring school radio clubs, loaning out beginner QRP rigs, and answering young operators first in a pileup ensures amateur radio thrives for decades to come, over.',
      },
      {
        speaker: 'Elena',
        style: FEMALE_STYLE,
        text: 'Elena: Seventy-three to all the youth operators, clubs, and listeners joining us tonight on seven dot one eight five!',
      },
    ],
  },
];

interface TopicCacheEntry {
  payload: Ham40mQsoAudioPayload;
  version: string;
}

const topicAudioCache = new Map<number, TopicCacheEntry>();
const inFlightTopics = new Map<number, Promise<Ham40mQsoAudioPayload>>();

// Dedicated module-scope v1beta client for Gemini 3.8 multi-speaker TTS
let ttsAiSingleton: GoogleGenAI | null = null;
function getTtsAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please check Settings > Secrets.');
  }
  if (!ttsAiSingleton) {
    ttsAiSingleton = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return ttsAiSingleton;
}

function formatUtcLabel(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function normalizeHam40mTopicIndex(raw: unknown): number {
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed)) return 0;
  const total = HAM_40M_TOPICS.length;
  return ((Math.floor(parsed) % total) + total) % total;
}

export function computeHam40mTopicVersion(
  topicIndex: number,
  propagation: PropagationConditions
): string {
  const idx = normalizeHam40mTopicIndex(topicIndex);
  const topic = HAM_40M_TOPICS[idx];
  const turns = topic.buildTurns(propagation);
  const raw = `gender-v3|${topic.id}|${turns.map((t) => `${t.speaker}:${t.text}`).join('|')}`;
  return `${topic.id}-${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 10)}`;
}

function loadDiskCache() {
  try {
    if (!fs.existsSync(DISK_CACHE_PATH)) return;
    const raw = fs.readFileSync(DISK_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as {
      topics?: Record<string, Ham40mQsoAudioPayload>;
    };
    if (!parsed.topics) return;
    for (const [key, payload] of Object.entries(parsed.topics)) {
      const idx = Number(key);
      if (
        Number.isInteger(idx) &&
        idx >= 0 &&
        idx < HAM_40M_TOPICS.length &&
        payload &&
        payload.topicId === HAM_40M_TOPICS[idx].id &&
        payload.audioMimeType === 'audio/wav' &&
        typeof payload.audioBase64 === 'string' &&
        payload.audioBase64.length > 100
      ) {
        const header = Buffer.from(payload.audioBase64.slice(0, 64), 'base64');
        const isRiff24k =
          header.length >= 28 &&
          header.subarray(0, 4).toString('ascii') === 'RIFF' &&
          header.readUInt32LE(24) >= 24000;
        if (isRiff24k) {
          topicAudioCache.set(idx, {
            payload: {
              ...payload,
              topicIndex: idx,
              nextTopicIndex: (idx + 1) % HAM_40M_TOPICS.length,
              totalTopics: HAM_40M_TOPICS.length,
            },
            version: payload.version || '',
          });
        }
      }
    }
  } catch {
    // Ignore corrupt or missing disk cache on boot
  }
}

function saveDiskCache() {
  try {
    const topics: Record<string, Ham40mQsoAudioPayload> = {};
    for (const [idx, entry] of topicAudioCache.entries()) {
      topics[String(idx)] = entry.payload;
    }
    fs.writeFileSync(DISK_CACHE_PATH, JSON.stringify({ topics }), 'utf8');
  } catch {
    // Ignore write errors in read-only environments
  }
}

loadDiskCache();

let tts40mQuotaCooldownUntilMs = 0;

function fetchBackupTtsChunk(text: string, lang: 'en-US' | 'en-GB'): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
      text
    )}&tl=${lang}&client=tw-ob`;
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`40m Backup TTS HTTP ${res.statusCode}`));
        }
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      }
    );
    req.on('error', reject);
    req.setTimeout(8000, () => {
      req.destroy(new Error('40m Backup TTS timeout'));
    });
  });
}

function cleanTurnTextForBackupTts(text: string): string {
  return text
    .replace(/^(Mark|Elena)\s*:\s*/i, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\|([^|]+)\|/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitBackupTtsChunks(text: string, maxLen = 170): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (trimmed.length > maxLen) {
      for (const w of trimmed.split(/\s+/)) {
        if ((cur + ' ' + w).trim().length > maxLen) {
          if (cur) chunks.push(cur.trim());
          cur = w;
        } else {
          cur = (cur + ' ' + w).trim();
        }
      }
    } else if ((cur + ' ' + trimmed).trim().length > maxLen) {
      if (cur) chunks.push(cur.trim());
      cur = trimmed;
    } else {
      cur = (cur + ' ' + trimmed).trim();
    }
  }
  if (cur) chunks.push(cur.trim());
  return chunks;
}

function run40mFfmpegToPcm16(
  mp3Buffer: Buffer,
  filter: string,
  sampleRate = 16000
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'mp3',
        '-i',
        'pipe:0',
        '-af',
        filter,
        '-ac',
        '1',
        '-ar',
        String(sampleRate),
        '-f',
        's16le',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error('40m ffmpeg gender shaping timed out'));
      }
    }, 6000);

    child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const pcm = Buffer.concat(outChunks);
      if (code === 0 && pcm.length > 64) {
        resolve(pcm);
      } else {
        reject(new Error(`40m ffmpeg exited ${code}: ${Buffer.concat(errChunks).toString('utf8')}`));
      }
    });

    child.stdin.on('error', () => {});
    child.stdin.end(mp3Buffer);
  });
}

async function transcodeBackupTurnToPcm16(
  mp3Buffer: Buffer,
  speaker: 'Mark' | 'Elena'
): Promise<Buffer> {
  const sampleRate = 16000;
  if (speaker === 'Mark') {
    // Shift both pitch (~112 Hz baritone) and vocal-tract formants downward for unmistakable adult male voice
    const ratio = 0.58;
    const rubberbandFilter = `aresample=${sampleRate},rubberband=pitch=${ratio}:formant=shifted,equalizer=f=115:t=q:w=1.2:g=5,equalizer=f=3200:t=q:w=1.2:g=-4`;
    try {
      return await run40mFfmpegToPcm16(mp3Buffer, rubberbandFilter, sampleRate);
    } catch {
      const tempo = Number((1 / ratio).toFixed(4));
      const fallbackFilter = `aresample=${sampleRate},asetrate=${sampleRate}*${ratio},aresample=${sampleRate},atempo=${tempo},equalizer=f=115:t=q:w=1.2:g=5,equalizer=f=3200:t=q:w=1.2:g=-4`;
      return run40mFfmpegToPcm16(mp3Buffer, fallbackFilter, sampleRate);
    }
  }

  // Bright natural adult female voice (~210-220 Hz) for Elena
  const femaleFilter = `aresample=${sampleRate},rubberband=pitch=1.03:formant=preserved,equalizer=f=2400:t=q:w=1.2:g=2`;
  try {
    return await run40mFfmpegToPcm16(mp3Buffer, femaleFilter, sampleRate);
  } catch {
    return run40mFfmpegToPcm16(mp3Buffer, `aresample=${sampleRate}`, sampleRate);
  }
}

function wrapPcm16MonoToWav(pcmBuffer: Buffer, sampleRate = 16000): Buffer {
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuffer]);
}

async function synthesizeDualSpeakerBackupTts(
  turns: Ham40mDialogueTurn[]
): Promise<{ base64Audio: string; mimeType: string }> {
  const turnPcmBuffers = await Promise.all(
    turns.map(async (turn) => {
      // Mark (K2MRK, US) uses male-shaped en-US; Elena (G4ELN, UK) uses natural female en-GB
      const lang: 'en-US' | 'en-GB' = turn.speaker === 'Mark' ? 'en-US' : 'en-GB';
      const clean = cleanTurnTextForBackupTts(turn.text);
      const chunks = splitBackupTtsChunks(clean);
      const mp3Chunks = await Promise.all(chunks.map((chunk) => fetchBackupTtsChunk(chunk, lang)));
      const combinedMp3 = Buffer.concat(mp3Chunks);
      return transcodeBackupTurnToPcm16(combinedMp3, turn.speaker);
    })
  );

  // Brief 220 ms VOX turnaround silence between Mark and Elena
  const pauseBuf = Buffer.alloc(Math.floor(16000 * 0.22) * 2);
  const interleaved: Buffer[] = [];
  for (let i = 0; i < turnPcmBuffers.length; i += 1) {
    interleaved.push(turnPcmBuffers[i]);
    if (i < turnPcmBuffers.length - 1) {
      interleaved.push(pauseBuf);
    }
  }
  const wavBuffer = wrapPcm16MonoToWav(Buffer.concat(interleaved), 16000);
  return {
    base64Audio: wavBuffer.toString('base64'),
    mimeType: 'audio/wav',
  };
}

function decodeMp3ToPcm24k(mp3Buffer: Buffer): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const ff = spawn('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'mp3',
      '-i',
      'pipe:0',
      '-af',
      'aresample=24000,highpass=f=90,acompressor=threshold=-20dB:ratio=2.8:attack=5:release=60:makeup=3.5dB,volume=6dB,alimiter=limit=0.94:attack=3:release=40',
      '-ac',
      '1',
      '-ar',
      '24000',
      '-f',
      's16le',
      'pipe:1',
    ]);
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try {
        ff.kill('SIGKILL');
      } catch {
        // Ignore kill error
      }
      resolve(null);
    }, 8000);
    ff.stdout.on('data', (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
    ff.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    ff.on('close', (code) => {
      clearTimeout(timer);
      const pcm = Buffer.concat(chunks);
      resolve(code === 0 && pcm.length > 1024 ? pcm : null);
    });
    ff.stdin.on('error', () => {});
    ff.stdin.end(mp3Buffer);
  });
}

async function synthesize40mNeuralTurnPcm24k(
  turn: Ham40mDialogueTurn
): Promise<Buffer | null> {
  const cleanText = cleanTurnTextForBackupTts(turn.text)
    .replace(/&/g, ' and ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanText) return null;

  // Mark (K2MRK): deep natural US adult male; Elena (G4ELN): crisp natural adult female
  const candidateVoices =
    turn.speaker === 'Mark'
      ? ['en-US-ChristopherNeural', 'en-US-BrianNeural', 'en-US-GuyNeural']
      : ['en-AU-NatashaNeural', 'en-GB-LibbyNeural', 'en-US-JennyNeural'];

  for (const voice of candidateVoices) {
    const tts = new MsEdgeTTS({
      connectionTimeoutMs: 3500,
      synthesisTimeoutMs: 11000,
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const mp3Buffer = await Promise.race([
        (async () => {
          await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
          const { audioStream } = tts.toStream(cleanText, { rate: '+10%' });
          const chunks: Buffer[] = [];
          for await (const chunk of audioStream) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          return Buffer.concat(chunks);
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`40m Edge neural TTS timeout (${voice})`)), 11000);
        }),
      ]);

      if (mp3Buffer.length >= 512) {
        const pcm = await decodeMp3ToPcm24k(mp3Buffer);
        if (pcm) return pcm;
      }
    } catch {
      // Try next voice in gender-matched pool
    } finally {
      if (timer) clearTimeout(timer);
      try {
        tts.close();
      } catch {
        // Ignore close error
      }
    }
  }
  return null;
}

async function synthesizeDualSpeakerNeuralTts(
  turns: Ham40mDialogueTurn[]
): Promise<{ base64Audio: string; mimeType: string } | null> {
  const turnPcmBuffers = await Promise.all(turns.map((turn) => synthesize40mNeuralTurnPcm24k(turn)));
  if (turnPcmBuffers.some((buf) => !buf)) {
    return null;
  }

  // Brief 220 ms VOX turnaround silence between Mark and Elena at 24 kHz
  const pauseBuf = Buffer.alloc(Math.floor(24000 * 0.22) * 2);
  const interleaved: Buffer[] = [];
  for (let i = 0; i < turnPcmBuffers.length; i += 1) {
    interleaved.push(turnPcmBuffers[i]!);
    if (i < turnPcmBuffers.length - 1) {
      interleaved.push(pauseBuf);
    }
  }
  const wavBuffer = wrapPcm16MonoToWav(Buffer.concat(interleaved), 24000);
  return {
    base64Audio: wavBuffer.toString('base64'),
    mimeType: 'audio/wav',
  };
}

async function synthesizeDualSpeakerWithRetry(
  turns: Ham40mDialogueTurn[]
): Promise<{ base64Audio: string; mimeType: string }> {
  const nowMs = Date.now();

  // 1. Studio 24 kHz dual-speaker neural human voices (Mark US male + Elena UK female)
  const neuralAudio = await synthesizeDualSpeakerNeuralTts(turns);
  if (neuralAudio) {
    return neuralAudio;
  }

  // 2. Gemini dual-speaker neural TTS
  if (process.env.GEMINI_API_KEY?.trim() && nowMs >= tts40mQuotaCooldownUntilMs) {
    try {
      const ttsAi = getTtsAiClient();
      const interactionPromise = ttsAi.interactions.create({
        model: 'gemini-3.8-flash-tts',
        input: turns.map((turn) => ({
          type: 'text' as const,
          text: turn.text,
          annotations: [
            {
              type: 'speech_metadata' as const,
              speaker: turn.speaker,
              style: turn.style,
            },
          ],
        })),
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: {
            speakers: [
              { speaker: 'Mark', voice: 'Fenrir' },
              { speaker: 'Elena', voice: 'Kore' },
            ],
          },
        },
        store: false,
      });

      // Observe eventual 429 rejections even if Promise.race times out early
      interactionPromise.catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes('429') ||
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.toLowerCase().includes('quota')
        ) {
          tts40mQuotaCooldownUntilMs = Date.now() + 30 * 60 * 1000;
        }
      });

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini 40m TTS timed out')), 4500)
      );

      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const base64Audio = interaction.output_audio?.data;
      const mimeType = interaction.output_audio?.mime_type || 'audio/wav';
      if (base64Audio && base64Audio.length > 200) {
        const rawBuf = Buffer.from(base64Audio, 'base64');
        if (rawBuf.length >= 12 && rawBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
          return { base64Audio, mimeType: 'audio/wav' };
        }
        return { base64Audio, mimeType };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.toLowerCase().includes('quota') ||
        msg.includes('timed out')
      ) {
        tts40mQuotaCooldownUntilMs = Date.now() + 30 * 60 * 1000;
      }
    }
  }

  // 3. Natural dual-accent backup TTS (Mark en-US / Elena en-GB) — never synthetic sine-wave oscillators
  const backup = await synthesizeDualSpeakerBackupTts(turns);
  if (backup.base64Audio.length > 500) {
    return backup;
  }

  throw new Error('Unable to synthesize 40m dual-speaker human voice audio');
}

async function generateTopicUncached(
  topicIndex: number,
  propagation: PropagationConditions
): Promise<Ham40mQsoAudioPayload> {
  const idx = normalizeHam40mTopicIndex(topicIndex);
  const topic = HAM_40M_TOPICS[idx];
  const turns = topic.buildTurns(propagation);
  const nowMs = Date.now();
  const version = computeHam40mTopicVersion(idx, propagation);
  const { base64Audio, mimeType } = await synthesizeDualSpeakerWithRetry(turns);

  const payload: Ham40mQsoAudioPayload = {
    band: '40m',
    frequencyHz: HAM_QSO_40M_BEACON.frequencyHz,
    frequencyLabel: '7.185 MHz',
    mode: 'LSB',
    callsign: 'K2MRK & G4ELN',
    speakers: ['Mark (K2MRK)', 'Elena (G4ELN)'],
    topicIndex: idx,
    nextTopicIndex: (idx + 1) % HAM_40M_TOPICS.length,
    totalTopics: HAM_40M_TOPICS.length,
    topicId: topic.id,
    topicTitle: topic.title,
    version,
    updatedUtc: formatUtcLabel(nowMs),
    generatedAtMs: nowMs,
    audioMimeType: mimeType,
    audioBase64: base64Audio,
  };

  topicAudioCache.set(idx, { payload, version });
  saveDiskCache();
  return payload;
}

function triggerTopicSynthesisInFlight(
  topicIndex: number,
  propagation: PropagationConditions
): Promise<Ham40mQsoAudioPayload> {
  const idx = normalizeHam40mTopicIndex(topicIndex);
  const existing = inFlightTopics.get(idx);
  if (existing) return existing;

  const job = generateTopicUncached(idx, propagation).finally(() => {
    if (inFlightTopics.get(idx) === job) {
      inFlightTopics.delete(idx);
    }
  });
  inFlightTopics.set(idx, job);
  return job;
}

/**
 * Serves a dual-speaker (male Mark K2MRK + female Elena G4ELN) ham radio conversation on 40m (7.185 MHz LSB).
 * Pre-warms the next topic in the background and falls back to any cached topic on transient errors
 * so the 40m QSO channel is always speaking continuously on frequency.
 */
export async function getHam40mQsoAudio(
  topicIndex: number,
  propagation: PropagationConditions,
  forceRefresh = false
): Promise<Ham40mQsoAudioPayload> {
  const idx = normalizeHam40mTopicIndex(topicIndex);
  const nextIdx = (idx + 1) % HAM_40M_TOPICS.length;
  const cached = topicAudioCache.get(idx);
  const currentVersion = computeHam40mTopicVersion(idx, propagation);

  // Pre-warm the next topic in the background so transitions between ham topics stay seamless
  if (!topicAudioCache.has(nextIdx)) {
    void triggerTopicSynthesisInFlight(nextIdx, propagation).catch(() => {});
  }

  if (!forceRefresh && cached) {
    // Refresh propagation-sensitive topic in background if solar indices shifted
    if (cached.version !== currentVersion) {
      void triggerTopicSynthesisInFlight(idx, propagation).catch(() => {});
    }
    return {
      ...cached.payload,
      topicIndex: idx,
      nextTopicIndex: nextIdx,
      totalTopics: HAM_40M_TOPICS.length,
    };
  }

  try {
    return await triggerTopicSynthesisInFlight(idx, propagation);
  } catch (err) {
    if (cached) {
      return {
        ...cached.payload,
        topicIndex: idx,
        nextTopicIndex: nextIdx,
        totalTopics: HAM_40M_TOPICS.length,
      };
    }
    // Keep 7.185 MHz speaking using any already-cached topic if this topic hit a transient blip
    for (const fallback of topicAudioCache.values()) {
      return {
        ...fallback.payload,
        nextTopicIndex: nextIdx,
        totalTopics: HAM_40M_TOPICS.length,
      };
    }
    throw err;
  }
}

export async function prewarmHam40mQso(propagation: PropagationConditions): Promise<void> {
  for (const idx of [0, 1]) {
    if (topicAudioCache.has(idx)) continue;
    try {
      await triggerTopicSynthesisInFlight(idx, propagation);
    } catch {
      // Non-fatal; retried on demand
    }
  }
}

export function getHam40mQsoMetadata() {
  return {
    band: '40m' as const,
    frequencyHz: HAM_QSO_40M_BEACON.frequencyHz,
    frequencyLabel: '7.185 MHz',
    mode: 'LSB' as const,
    callsign: 'K2MRK & G4ELN',
    speakers: ['Mark (K2MRK)', 'Elena (G4ELN)'],
    totalTopics: HAM_40M_TOPICS.length,
    readyTopics: Array.from(topicAudioCache.keys()).sort((a, b) => a - b),
    topics: HAM_40M_TOPICS.map((t, index) => ({ index, id: t.id, title: t.title })),
  };
}

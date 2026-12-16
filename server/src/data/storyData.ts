export interface StoryRoleCard {
  roleName: string;
  itemName: string;
  abilityHint: string;
}

export interface StoryChoiceDef {
  label: string;
  detail: string;
  favoredRole: string;
  baseOutcome: string;
  synergyOutcome: string;
  survivalDelta: number;
  synergyBonusDelta: number;
  discoveryPts: number;
}

export interface StoryChapterDef {
  title: string;
  scene: string;
  choices: [StoryChoiceDef, StoryChoiceDef, StoryChoiceDef];
}

export interface StoryArcDef {
  id: string;
  title: string;
  chapters: [StoryChapterDef, StoryChapterDef, StoryChapterDef, StoryChapterDef];
}

export const CHRONICLE_ROLES: StoryRoleCard[] = [
  { roleName: 'Engineer', itemName: 'Plasma Cutter', abilityHint: 'Excels at hull breaches & reactor repairs' },
  { roleName: 'Medic', itemName: 'Nano-Medkit', abilityHint: 'Stabilizes crew injuries & bio-hazards' },
  { roleName: 'Hacker', itemName: 'Cipher Key', abilityHint: 'Unlocks security locks & overrides AI' },
  { roleName: 'Scout', itemName: 'Grapple Drone', abilityHint: 'Maps hazards & spots hidden routes' },
  { roleName: 'Quartermaster', itemName: 'Shield Cell', abilityHint: 'Absorbs blasts & powers emergency barriers' },
  { roleName: 'Chronomancer', itemName: 'Pulse Beacon', abilityHint: 'Buys extra seconds during collapses' },
  { roleName: 'Navigator', itemName: 'Star Chart', abilityHint: 'Charts safe escape vectors under pressure' },
  { roleName: 'Guard', itemName: 'Kinetic Brace', abilityHint: 'Holds blast doors & clears debris' },
];

export const CHRONICLE_ARCS: StoryArcDef[] = [
  {
    id: 'space-station',
    title: 'Space Station Meltdown',
    chapters: [
      {
        title: 'Chapter 1: Coolant Rupture',
        scene: 'Alarm sirens flare across Orbital Rig Helios! Coolant Pipe B is venting plasma into the crew corridor.',
        choices: [
          {
            label: 'Weld Bypass Valve',
            detail: 'Seal the rupture directly before pressure spikes.',
            favoredRole: 'Engineer',
            baseOutcome: 'The crew clamps the pipe manually, taking minor heat damage.',
            synergyOutcome: 'The Engineer slices a clean bypass with the Plasma Cutter—zero heat loss!',
            survivalDelta: -10,
            synergyBonusDelta: 10,
            discoveryPts: 150,
          },
          {
            label: 'Purge Sector Airlock',
            detail: 'Vent the corridor briefly to starve thermal surge.',
            favoredRole: 'Hacker',
            baseOutcome: 'Airlock cycling drains reserves, but halts the flame.',
            synergyOutcome: 'The Hacker overrides airlock safeties with the Cipher Key for a pinpoint purge!',
            survivalDelta: -12,
            synergyBonusDelta: 12,
            discoveryPts: 140,
          },
          {
            label: 'Evacuate via Service Shaft',
            detail: 'Abandon Deck B and regroup near Core Alpha.',
            favoredRole: 'Scout',
            baseOutcome: 'Everyone scrambles out safely, though equipment is left behind.',
            synergyOutcome: 'The Scout maps a shortcut with the Grapple Drone and salvages spare cells!',
            survivalDelta: -5,
            synergyBonusDelta: 8,
            discoveryPts: 120,
          },
        ],
      },
      {
        title: 'Chapter 2: Rogue Med-Bay',
        scene: 'Toxic cryo-mist floods the Med-Bay as automated quarantine shutters slam half-shut!',
        choices: [
          {
            label: 'Neutralize Cryo-Fumes',
            detail: 'Deploy bio-filters and treat exposed crewmates.',
            favoredRole: 'Medic',
            baseOutcome: 'Crew coughs through the haze while sealing vents.',
            synergyOutcome: 'The Medic deploys the Nano-Medkit aerosol, neutralizing every drop!',
            survivalDelta: -12,
            synergyBonusDelta: 15,
            discoveryPts: 160,
          },
          {
            label: 'Brace Blast Shutters',
            detail: 'Force open the steel bulkhead so everyone clears out.',
            favoredRole: 'Guard',
            baseOutcome: 'The shutters bend under strain before snapping shut behind you.',
            synergyOutcome: 'The Guard wedges the Kinetic Brace cleanly, saving every crew member!',
            survivalDelta: -10,
            synergyBonusDelta: 10,
            discoveryPts: 140,
          },
          {
            label: 'Cut Emergency Power',
            detail: 'Kill station grid briefly to reset quarantine AI.',
            favoredRole: 'Quartermaster',
            baseOutcome: 'Darkness drops briefly before emergency lights flicker back.',
            synergyOutcome: 'The Quartermaster routes the Shield Cell to keep life support steady!',
            survivalDelta: -14,
            synergyBonusDelta: 14,
            discoveryPts: 150,
          },
        ],
      },
      {
        title: 'Chapter 3: Core Containment',
        scene: 'Reactor Core Omega enters redline! A solar flare disrupts all docking thrusters.',
        choices: [
          {
            label: 'Override Core Damper',
            detail: 'Hack the thermal limiter past safety thresholds.',
            favoredRole: 'Hacker',
            baseOutcome: 'Control rods drop sluggishly after tense seconds.',
            synergyOutcome: 'The Hacker cracks the damper firewall in 2 seconds flat!',
            survivalDelta: -15,
            synergyBonusDelta: 15,
            discoveryPts: 180,
          },
          {
            label: 'Sync Escape Pod Trajectory',
            detail: 'Calculate a slingshot orbit past Titan rings.',
            favoredRole: 'Navigator',
            baseOutcome: 'Rough trajectory locked—heavy G-forces incoming.',
            synergyOutcome: 'The Navigator plots a butter-smooth Star Chart orbital slingshot!',
            survivalDelta: -8,
            synergyBonusDelta: 10,
            discoveryPts: 165,
          },
          {
            label: 'Deploy Temporal Dampener',
            detail: 'Slow core cascade long enough to seal pods.',
            favoredRole: 'Chronomancer',
            baseOutcome: 'Radiation spikes briefly before containment holds.',
            synergyOutcome: 'The Chronomancer fires the Pulse Beacon, freezing the meltdown!',
            survivalDelta: -12,
            synergyBonusDelta: 14,
            discoveryPts: 175,
          },
        ],
      },
      {
        title: 'Chapter 4: Pod Launch!',
        scene: 'Debris rains across the hangar bay as Launch Pad 4 counts down from 10!',
        choices: [
          {
            label: 'Cut Magnetic Clamps',
            detail: 'Sever jammed umbilical cables manually.',
            favoredRole: 'Engineer',
            baseOutcome: 'Sparks fly as the clamps snap loose at T-minus 1!',
            synergyOutcome: 'The Engineer shears every clamp cleanly—rocket clears the bay!',
            survivalDelta: -8,
            synergyBonusDelta: 12,
            discoveryPts: 200,
          },
          {
            label: 'Raise Forward Deflector',
            detail: 'Tank through falling gantry steel on liftoff.',
            favoredRole: 'Quartermaster',
            baseOutcome: 'Hull rattles violently against debris!',
            synergyOutcome: 'The Quartermaster supercharges hull shields—not a single scratch!',
            survivalDelta: -10,
            synergyBonusDelta: 14,
            discoveryPts: 190,
          },
          {
            label: 'Thread Asteroid Corridor',
            detail: 'Burn full throttle through the shattered ring.',
            favoredRole: 'Scout',
            baseOutcome: 'Near-miss scrapes the port thruster before clear space!',
            synergyOutcome: 'The Scout drone guides you cleanly out into open orbit!',
            survivalDelta: -8,
            synergyBonusDelta: 10,
            discoveryPts: 185,
          },
        ],
      },
    ],
  },
  {
    id: 'sunken-temple',
    title: 'Sunken Temple Expedition',
    chapters: [
      {
        title: 'Chapter 1: Tidal Gate',
        scene: 'Your bathysphere docks inside a glowing abyssal cavern as ancient stone gears begin grinding.',
        choices: [
          {
            label: 'Decode Rune Lock',
            detail: 'Translate the bioluminescent glyph sequence.',
            favoredRole: 'Hacker',
            baseOutcome: 'Wrong glyph triggers a pressure jet before the gate opens.',
            synergyOutcome: 'The Hacker matches the harmonic cipher—the vault parts silently!',
            survivalDelta: -10,
            synergyBonusDelta: 10,
            discoveryPts: 150,
          },
          {
            label: 'Scout Upper Ledge',
            detail: 'Send a probe up the flooded skylight.',
            favoredRole: 'Scout',
            baseOutcome: 'Slippery climb bruises the team, revealing a side passage.',
            synergyOutcome: 'The Scout Grapple Drone pulls down a dry air-pocket bridge!',
            survivalDelta: -8,
            synergyBonusDelta: 10,
            discoveryPts: 145,
          },
          {
            label: 'Reinforce Bathysphere',
            detail: 'Brace the hull before rushing the current.',
            favoredRole: 'Engineer',
            baseOutcome: 'Steel groans under depth pressure as you push through.',
            synergyOutcome: 'The Engineer welds extra titanium struts—flawless entry!',
            survivalDelta: -12,
            synergyBonusDelta: 14,
            discoveryPts: 155,
          },
        ],
      },
      {
        title: 'Chapter 2: Venomous Coral Hall',
        scene: 'Glowing anemones release neuro-spores as the cavern ceiling begins trembling.',
        choices: [
          {
            label: 'Purify Diving Suits',
            detail: 'Flush respirators and neutralize spore toxins.',
            favoredRole: 'Medic',
            baseOutcome: 'Dizziness slows the squad through the coral arch.',
            synergyOutcome: 'The Medic Nano-Medkit neutralizes every spore instantly!',
            survivalDelta: -12,
            synergyBonusDelta: 15,
            discoveryPts: 165,
          },
          {
            label: 'Hold Falling Pillars',
            detail: 'Support the cracked archway for the crew.',
            favoredRole: 'Guard',
            baseOutcome: 'Rubble grazes the rearguard as everyone sprints clear.',
            synergyOutcome: 'The Guard Kinetic Brace locks the pillar—zero injuries!',
            survivalDelta: -10,
            synergyBonusDelta: 12,
            discoveryPts: 155,
          },
          {
            label: 'Chart Thermal Currents',
            detail: 'Ride warm vents above the coral bed.',
            favoredRole: 'Navigator',
            baseOutcome: 'Turbulent currents toss the team toward the altar.',
            synergyOutcome: 'The Navigator rides a calm thermal stream straight across!',
            survivalDelta: -8,
            synergyBonusDelta: 10,
            discoveryPts: 150,
          },
        ],
      },
      {
        title: 'Chapter 3: The Leviathan Vault',
        scene: 'A colossal mechanical serpent awakens around the Star Relic pedestal!',
        choices: [
          {
            label: 'Dazzle Optical Sensors',
            detail: 'Deploy a timed strobe pulse to stun the guardian.',
            favoredRole: 'Chronomancer',
            baseOutcome: 'The guardian swipes near the pedestal before resetting.',
            synergyOutcome: 'The Chronomancer Pulse Beacon locks the construct in stasis!',
            survivalDelta: -14,
            synergyBonusDelta: 15,
            discoveryPts: 185,
          },
          {
            label: 'Shield Relic Extraction',
            detail: 'Form a protective dome while lifting the idol.',
            favoredRole: 'Quartermaster',
            baseOutcome: 'Shockwaves rattle your gear during extraction.',
            synergyOutcome: 'The Quartermaster Shield Cell absorbs the blast effortlessly!',
            survivalDelta: -12,
            synergyBonusDelta: 14,
            discoveryPts: 175,
          },
          {
            label: 'Sever Anchor Chains',
            detail: 'Drop the vault chandelier onto the guardian.',
            favoredRole: 'Engineer',
            baseOutcome: 'Heavy splash knocks everyone back as the relic pops free.',
            synergyOutcome: 'The Engineer Plasma Cutter drops the chandelier with surgical precision!',
            survivalDelta: -10,
            synergyBonusDelta: 12,
            discoveryPts: 180,
          },
        ],
      },
      {
        title: 'Chapter 4: Abyssal Ascent',
        scene: 'The trench floor collapses behind you—ride the thermal geyser back to the surface!',
        choices: [
          {
            label: 'Plot Surface Rift',
            detail: 'Steer through narrow basalt chimneys.',
            favoredRole: 'Navigator',
            baseOutcome: 'Scraped hull panels rattle as sunlight breaks above!',
            synergyOutcome: 'The Navigator threads the trench cleanly—record ascent time!',
            survivalDelta: -8,
            synergyBonusDelta: 12,
            discoveryPts: 200,
          },
          {
            label: 'Tether Stragglers',
            detail: 'Reel in drifting gear and crew before the surge.',
            favoredRole: 'Scout',
            baseOutcome: 'Close call at the cavern mouth before breaching surface.',
            synergyOutcome: 'The Scout Grapple Drone snags every relic crate safely!',
            survivalDelta: -10,
            synergyBonusDelta: 14,
            discoveryPts: 190,
          },
          {
            label: 'Seal Pressure Cracks',
            detail: 'Patch leaking suit seals during rapid decompression.',
            favoredRole: 'Medic',
            baseOutcome: 'Crew surfaces exhausted but alive with the relic!',
            synergyOutcome: 'The Medic stabilizes oxygen levels—100% healthy crew!',
            survivalDelta: -8,
            synergyBonusDelta: 12,
            discoveryPts: 195,
          },
        ],
      },
    ],
  },
  {
    id: 'cyber-heist',
    title: 'Cyber Heist: Neon Vault',
    chapters: [
      {
        title: 'Chapter 1: Skybridge Laser Grid',
        scene: 'Sweeping crimson security beams guard the 90th-floor skybridge into Helios Corp.',
        choices: [
          {
            label: 'Spoof Security Loop',
            detail: 'Inject a loop packet into the optical grid.',
            favoredRole: 'Hacker',
            baseOutcome: 'Flickering lasers singe a sleeve before dropping.',
            synergyOutcome: 'The Hacker Cipher Key freezes the grid for 30 clean seconds!',
            survivalDelta: -10,
            synergyBonusDelta: 12,
            discoveryPts: 155,
          },
          {
            label: 'Zip Across Exterior',
            detail: 'Swing below the skybridge trusses in the rain.',
            favoredRole: 'Scout',
            baseOutcome: 'Gusting winds slam the crew against glass.',
            synergyOutcome: 'The Scout Grapple Drone anchors a silent high-wire crossing!',
            survivalDelta: -8,
            synergyBonusDelta: 10,
            discoveryPts: 145,
          },
          {
            label: 'Short-Circuit Junction',
            detail: 'Tap the maintenance conduit cleanly.',
            favoredRole: 'Engineer',
            baseOutcome: 'Arc flash trips a local alert before clearing.',
            synergyOutcome: 'The Engineer cleanly bypasses the relay—zero alarms!',
            survivalDelta: -12,
            synergyBonusDelta: 14,
            discoveryPts: 150,
          },
        ],
      },
      {
        title: 'Chapter 2: Drone Patrol Atrium',
        scene: 'Six hunter-drones sweep the hologram atrium while ICE trace ticks upward!',
        choices: [
          {
            label: 'EMP Jamming Pulse',
            detail: 'Drop a localized static shield around the squad.',
            favoredRole: 'Quartermaster',
            baseOutcome: 'Two drones graze the edge before shutting down.',
            synergyOutcome: 'The Quartermaster Shield Cell scrambles every drone mid-air!',
            survivalDelta: -12,
            synergyBonusDelta: 14,
            discoveryPts: 165,
          },
          {
            label: 'Freeze Trace Clock',
            detail: 'Desync server timestamps for 15 seconds.',
            favoredRole: 'Chronomancer',
            baseOutcome: 'Trace slows momentarily as you sprint past pillars.',
            synergyOutcome: 'The Chronomancer Pulse Beacon halts the trace clock cold!',
            survivalDelta: -10,
            synergyBonusDelta: 12,
            discoveryPts: 170,
          },
          {
            label: 'Hold Server Door',
            detail: 'Lock down the patrol bulkhead behind you.',
            favoredRole: 'Guard',
            baseOutcome: 'Drones slam the door as the team slips inside.',
            synergyOutcome: 'The Guard Kinetic Brace jams the bulkhead permanently!',
            survivalDelta: -10,
            synergyBonusDelta: 12,
            discoveryPts: 155,
          },
        ],
      },
      {
        title: 'Chapter 3: Cryo-Mainframe Core',
        scene: 'The quantum vault sits behind a sub-zero biometric lock and armed turret.',
        choices: [
          {
            label: 'Slice Vault Hinges',
            detail: 'Bypass biometrics and cut straight into the rack.',
            favoredRole: 'Engineer',
            baseOutcome: 'Turret grazes armor before the drive pops loose.',
            synergyOutcome: 'The Engineer Plasma Cutter extracts the core in 4 seconds!',
            survivalDelta: -14,
            synergyBonusDelta: 16,
            discoveryPts: 185,
          },
          {
            label: 'Crack Quantum Key',
            detail: 'Decrypt the vault cleanly without tripping alarms.',
            favoredRole: 'Hacker',
            baseOutcome: 'Partial alarm trips as the data finishes downloading.',
            synergyOutcome: 'The Hacker Cipher Key downloads double payload undetected!',
            survivalDelta: -10,
            synergyBonusDelta: 12,
            discoveryPts: 195,
          },
          {
            label: 'Patch Bio-Shock',
            detail: 'Keep the crew warm & alert inside the cryo-chamber.',
            favoredRole: 'Medic',
            baseOutcome: 'Frostbite slows extraction before escaping the vault.',
            synergyOutcome: 'The Medic Nano-Medkit keeps everyone at peak focus!',
            survivalDelta: -12,
            synergyBonusDelta: 14,
            discoveryPts: 175,
          },
        ],
      },
      {
        title: 'Chapter 4: Rooftop Extraction',
        scene: 'Searchlights lock onto the helipad as corporate choppers close from three sides!',
        choices: [
          {
            label: 'Steer Through Fog Bank',
            detail: 'Dive below the neon cloud layer into blind alleys.',
            favoredRole: 'Navigator',
            baseOutcome: 'Narrow rooftop graze before vanishing into traffic!',
            synergyOutcome: 'The Navigator Star Chart route loses every pursuer cleanly!',
            survivalDelta: -8,
            synergyBonusDelta: 12,
            discoveryPts: 200,
          },
          {
            label: 'Grapple Cargo Crane',
            detail: 'Hijack the sky-crane rail across to the safe house.',
            favoredRole: 'Scout',
            baseOutcome: 'Hard landing on the adjacent roof with the drive intact!',
            synergyOutcome: 'The Scout Grapple Drone lands the whole crew smoothly!',
            survivalDelta: -10,
            synergyBonusDelta: 14,
            discoveryPts: 190,
          },
          {
            label: 'Overload Beacon Decoy',
            detail: 'Broadcast false signals across all city towers.',
            favoredRole: 'Chronomancer',
            baseOutcome: 'Pursuers split late—you vanish into the night!',
            synergyOutcome: 'The Chronomancer Pulse Beacon ghosts your team completely!',
            survivalDelta: -8,
            synergyBonusDelta: 12,
            discoveryPts: 195,
          },
        ],
      },
    ],
  },
];

export interface CaseFileDef {
  id: string;
  title: string;
  setting: string;
  suspectNames: string[];
  acts: [string, string, string];
  culpritClues: [string, string, string];
  innocentClues: string[];
  motives: string[];
}

export const ALIBI_CASES: CaseFileDef[] = [
  {
    id: 'orient-orbit',
    title: 'Midnight on the Orient Orbit',
    setting: 'Luxury Space-Train — Dining Car 4 during the 22:15 Blackout',
    suspectNames: [
      'Baroness Thorne',
      'Dr. Mercer',
      'Captain Vance',
      'Chef Moreau',
      'Countess Lin',
      'Inspector Hale',
      'Maestro Kael',
      'Lady Astrid',
    ],
    acts: [
      'Act 1: Lord Sterling collapsed at 22:16 during the 60-second power blackout. A shattered crystal decanter lies near the service door.',
      'Act 2: Security logs show only ONE passenger left their claimed cabin during 22:10–22:25—leaving a trace of blue velvet lint on the latch.',
      'Act 3: Forensics matched the poison to a rare orchid vial hidden inside a hollow pocket watch carried by the true culprit!',
    ],
    culpritClues: [
      'Your watch stopped at 22:15, and you slipped out via the dark pantry.',
      'You wiped blue velvet lint off your cuff right after the lights returned.',
      'The hollow watch clasp still smells faintly of bitter orchid.',
    ],
    innocentClues: [
      'You heard hurried footsteps passing Cabin 2 toward the Dining Car at 22:14.',
      'You noticed someone wearing dark velvet adjusting their watch at 22:18.',
      'Your alibi witness confirms you never left the Observation Lounge.',
      'The pantry latch was unlocked from the inside just before 22:15.',
      'A faint scent of rare orchid lingered near the back corridor.',
      'You saw a silhouette duck behind the brass tea cart during the blackout.',
      'Kitchen staff confirmed no poison entered through the main soup tureen.',
    ],
    motives: [
      'Preventing Lord Sterling from exposing forged orbital bonds.',
      'Recovering a stolen heirloom deed locked in Sterling’s briefcase.',
      'Settling an old syndicate debt before arrival at Lunar Station.',
    ],
  },
  {
    id: 'velvet-gallery',
    title: 'The Velvet Gallery Murder',
    setting: 'Midnight Private Auction — Hall of Mirrors',
    suspectNames: [
      'Curator Solis',
      'Duchess Vera',
      'Dealer Cross',
      'Restorer Sato',
      'Critic Monroe',
      'Collector Rook',
      'Archivist Nyx',
      'Patron Dante',
    ],
    acts: [
      'Act 1: Auctioneer Bell fell silent at 23:04 behind the velvet curtain moments before Lot #13 went live.',
      'Act 2: UV sweep reveals fluorescent restoration paint tracked across the west alcove toward the culprit’s claimed station.',
      'Act 3: The missing forged ledger was found tucked beneath a false frame—signed with the culprit’s private ink stamp!',
    ],
    culpritClues: [
      'You slipped behind the velvet curtain at 23:02 while bidding distracted guests.',
      'A smudge of UV restoration paint stained your left glove.',
      'Your private ink stamp matches the forged Lot #13 provenance seal.',
    ],
    innocentClues: [
      'You stayed by the champagne fountain conversing with two guards at 23:04.',
      'You spotted someone carrying a heavy gilt frame near the west alcove.',
      'UV paint glows brightly only on canvases restored within the last hour.',
      'Someone dropped a brass ink stamp near the velvet curtain.',
      'The auction bell rang late because the backstage cord had been cut.',
      'You heard whisper-quiet footsteps slipping past the Sculpture Wing.',
      'Lot #13 was swapped before the second bell chimed.',
    ],
    motives: [
      'Covering up a multi-million-credit art forgery ring.',
      'Silencing Bell before the authenticity audit went public.',
      'Claiming the hidden Crown Sketch before bidding opened.',
    ],
  },
  {
    id: 'frost-peak',
    title: 'Last Signal at Frost Peak',
    setting: 'Arctic Observatory — Sub-Zero Radio Tower',
    suspectNames: [
      'Dr. Arden',
      'Pilot Riggs',
      'Botanist Faye',
      'Tech Kowalski',
      'Commander Choi',
      'Geologist Bram',
      'Medic Vale',
      'Radio Op Juno',
    ],
    acts: [
      'Act 1: Chief Scientist Reed’s oxygen regulator failed inside the locked dome at 01:40 during a whiteout.',
      'Act 2: Snow-boot prints lead from the radio shack—specifically a size with a chipped crampon spike.',
      'Act 3: Recovered black-box audio catches the culprit overriding the dome valve using an admin override key!',
    ],
    culpritClues: [
      'You stepped into the whiteout at 01:38 despite claiming you were asleep.',
      'Your left crampon spike snapped off near the dome hatch.',
      'You pocketed the admin override key right after the valve locked.',
    ],
    innocentClues: [
      'You were logging barometric readings in the Mess Hall at 01:40.',
      'A single boot print outside the dome had a missing outer spike.',
      'The admin override key was missing from its rack at 01:35.',
      'You heard the radio shack door slam against the gale at 01:42.',
      'Oxygen pressure only dropped after a manual hex-key override.',
      'Tea was still steaming on your desk when the alarm sounded.',
      'Someone hid wet snow boots near the boiler pipe.',
    ],
    motives: [
      'Hiding falsified climate core samples before the morning airlift.',
      'Preventing Reed from transmitting the distress whistleblower report.',
      'Sabotaging the expedition patent to sell rival drilling coordinates.',
    ],
  },
];

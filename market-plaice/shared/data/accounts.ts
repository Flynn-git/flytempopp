import type { Account } from './types';

// Prospective data-platform clients: organisations whose products depend on choosing,
// modelling and validating battery cells. Seed list from public reporting to late 2026.
export const accounts: Account[] = [
  // Automotive
  { id: 'jlr', name: 'JLR', sector: 'Automotive', hq: 'Coventry, UK', region: 'UK', heat: 3, url: 'https://www.jaguarlandrover.com',
    need: 'Electrified Modular Architecture (EMA) programme with Agratas cells; pack and thermal simulation for new BEVs.',
    signals: ['New-generation Jaguar BEVs launching', 'Anchor customer for the Agratas Somerset gigafactory'] },
  { id: 'nissan', name: 'Nissan (Sunderland)', sector: 'Automotive', hq: 'Sunderland, UK', region: 'UK', heat: 2, url: 'https://www.nissan.co.uk',
    need: 'New Leaf and future BEVs on AESC Sunderland cells; supplier ecosystem needs cell models.',
    signals: ['EV36Zero hub with AESC plant 2'] },
  { id: 'bmw', name: 'BMW Group', sector: 'Automotive', hq: 'Munich, Germany', region: 'Europe', heat: 3, url: 'https://www.bmwgroup.com',
    need: 'Neue Klasse Gen6 cylindrical cells from several suppliers (CATL, EVE and others); multi-supplier comparison.',
    signals: ['Neue Klasse production started (2025)', 'Solid-state test vehicles with Solid Power cells'] },
  { id: 'vwgroup', name: 'Volkswagen Group', sector: 'Automotive', hq: 'Wolfsburg, Germany', region: 'Europe', heat: 2, url: 'https://www.volkswagen-group.com',
    need: 'Unified cell rollout across brands; parallel sourcing from external suppliers.', signals: ['PowerCo unified cell ramp'] },
  { id: 'stellantis', name: 'Stellantis', sector: 'Automotive', hq: 'Amsterdam, Netherlands', region: 'Europe', heat: 2, url: 'https://www.stellantis.com',
    need: 'LFP from the CATL Zaragoza JV plus NMC from ACC, Samsung SDI and LGES; Factorial solid-state demo fleet.',
    signals: ['Zaragoza LFP plant under construction', 'Factorial demo fleet 2026'] },
  { id: 'renault', name: 'Renault Group / Ampere', sector: 'Automotive', hq: 'Paris, France', region: 'Europe', heat: 2, url: 'https://www.renaultgroup.com',
    need: 'LFP and NMC sourcing (AESC, Verkor, LGES); cell-to-pack for affordable EVs.', signals: ['LFP cell-to-pack planned from 2026'] },
  { id: 'mercedes', name: 'Mercedes-Benz', sector: 'Automotive', hq: 'Stuttgart, Germany', region: 'Europe', heat: 2, url: 'https://group.mercedes-benz.com',
    need: 'MMA and AMG.EA platforms; Factorial solid-state road testing; ACC shareholder.', signals: ['Solid-state road test (2025)'] },
  { id: 'volvo', name: 'Volvo Cars', sector: 'Automotive', hq: 'Gothenburg, Sweden', region: 'Europe', heat: 1, url: 'https://www.volvocars.com',
    need: 'Re-sourcing after the Northvolt collapse; in-house battery engineering in Gothenburg.', signals: ['Took full ownership of Novo Energy JV (2025)'] },
  { id: 'rivian', name: 'Rivian', sector: 'Automotive', hq: 'Irvine, USA', region: 'North America', heat: 3, url: 'https://rivian.com',
    need: 'R2 platform on 4695 cylindrical cells; multi-chemistry packs (LFP and NMC).', signals: ['R2 production start 2026'] },
  { id: 'gm', name: 'General Motors', sector: 'Automotive', hq: 'Detroit, USA', region: 'North America', heat: 2, url: 'https://www.gm.com',
    need: 'LMR prismatic and LFP introduction alongside NCMA Ultium cells.', signals: ['LMR programme with LGES announced 2025'] },
  { id: 'ford', name: 'Ford', sector: 'Automotive', hq: 'Dearborn, USA', region: 'North America', heat: 2, url: 'https://www.ford.com',
    need: 'LFP from Marshall (CATL licence) for the low-cost Universal EV platform.', signals: ['Universal EV platform announced (2025)'] },
  { id: 'slate', name: 'Slate Auto', sector: 'Automotive', hq: 'Troy, Michigan, USA', region: 'North America', heat: 2, url: 'https://www.slate.auto',
    need: 'Low-cost EV start-up selecting LFP cells and pack design.', signals: ['Pre-orders opened 2025; production planned 2026'] },
  { id: 'hyundai', name: 'Hyundai Motor Group', sector: 'Automotive', hq: 'Seoul, South Korea', region: 'Asia-Pacific', heat: 1, url: 'https://www.hyundaimotorgroup.com',
    need: 'US JVs with LGES and SK On; in-house solid-state R&D at Uiwang.', signals: ['Georgia metaplant ramp'] },
  { id: 'tatamotors', name: 'Tata Motors', sector: 'Automotive', hq: 'Mumbai, India', region: 'Asia-Pacific', heat: 2, url: 'https://www.tatamotors.com',
    need: 'Agratas cells for Indian EVs; rapid model range expansion.', signals: ['Agratas Sanand plant'] },

  // Drones and UAS
  { id: 'anduril', name: 'Anduril Industries', sector: 'Drones & UAS', hq: 'Costa Mesa, USA', region: 'North America', heat: 3, url: 'https://www.anduril.com',
    need: 'Autonomous aircraft and loitering munitions; Arsenal-1 factory in Ohio needs qualified cell supply.',
    signals: ['Arsenal-1 hyperscale factory announced (2025)', 'UK expansion'] },
  { id: 'shieldai', name: 'Shield AI', sector: 'Drones & UAS', hq: 'San Diego, USA', region: 'North America', heat: 2, url: 'https://shield.ai',
    need: 'V-BAT VTOL and future aircraft; energy density and cold-weather performance.', signals: ['International V-BAT orders'] },
  { id: 'skydio', name: 'Skydio', sector: 'Drones & UAS', hq: 'San Mateo, USA', region: 'North America', heat: 2, url: 'https://www.skydio.com',
    need: 'Non-Chinese cell supply after Chinese sanctions hit its battery supplier (2024).', signals: ['Battery supply disruption from Chinese sanctions'] },
  { id: 'helsing', name: 'Helsing', sector: 'Drones & UAS', hq: 'Munich, Germany', region: 'Europe', heat: 3, url: 'https://helsing.ai',
    need: 'HX-2 strike drones at volume; European cell sourcing.', signals: ['Resilience factories in Germany and UK (2025)'] },
  { id: 'quantumsystems', name: 'Quantum Systems', sector: 'Drones & UAS', hq: 'Moosburg, Germany', region: 'Europe', heat: 2, url: 'https://quantum-systems.com',
    need: 'Vector and Twister eVTOL drones; endurance depends on cell choice.', signals: ['Large Ukraine and Bundeswehr orders'] },
  { id: 'tekever', name: 'Tekever', sector: 'Drones & UAS', hq: 'Lisbon, Portugal', region: 'Europe', heat: 2, url: 'https://www.tekever.com',
    need: 'Long-endurance UAS; UK manufacturing in Swansea.', signals: ['UK factory investment (2025)'] },
  { id: 'stark', name: 'Stark Defence', sector: 'Drones & UAS', hq: 'Berlin, Germany', region: 'Europe', heat: 2, url: 'https://stark-defence.com',
    need: 'Loitering munitions at scale; UK and German production.', signals: ['UK and German production plans'] },

  // Aerospace and eVTOL
  { id: 'joby', name: 'Joby Aviation', sector: 'Aerospace & eVTOL', hq: 'Santa Cruz, USA', region: 'North America', heat: 2, url: 'https://www.jobyaviation.com',
    need: 'Certification-grade cell data; production scale-up in Ohio and Dubai launch.', signals: ['Dubai commercial launch planned 2026'] },
  { id: 'archer', name: 'Archer Aviation', sector: 'Aerospace & eVTOL', hq: 'San Jose, USA', region: 'North America', heat: 2, url: 'https://archer.com',
    need: 'Midnight pack (Molicel cells reported); defence variant with Anduril.', signals: ['UAE launch plans', 'Defence hybrid aircraft with Anduril'] },
  { id: 'vertical', name: 'Vertical Aerospace', sector: 'Aerospace & eVTOL', hq: 'Bristol, UK', region: 'UK', heat: 3, url: 'https://vertical-aerospace.com',
    need: 'VX4 in-house battery development and a hybrid-electric variant; UK certification.', signals: ['Piloted transition flights (2025)', 'Hybrid variant announced'] },
  { id: 'beta', name: 'Beta Technologies', sector: 'Aerospace & eVTOL', hq: 'Burlington, Vermont, USA', region: 'North America', heat: 2, url: 'https://www.beta.team',
    need: 'CX300 and ALIA aircraft, charging network, and electric motors sold to third parties.', signals: ['Listed on NYSE (2025)'] },
  { id: 'eve-air', name: 'Eve Air Mobility', sector: 'Aerospace & eVTOL', hq: 'Melbourne, Florida, USA', region: 'Latin America', heat: 2, url: 'https://eveairmobility.com',
    need: 'Embraer-backed eVTOL; battery supplier selection for production aircraft.', signals: ['Prototype flight campaign (2025–26)'] },
  { id: 'airbus', name: 'Airbus', sector: 'Aerospace & eVTOL', hq: 'Toulouse, France', region: 'Europe', heat: 1, url: 'https://www.airbus.com',
    need: 'Hybrid-electric research, CityAirbus NextGen (paused) and satellite batteries.', signals: ['CityAirbus programme paused (2025)'] },

  // Defence
  { id: 'bae', name: 'BAE Systems', sector: 'Defence', hq: 'Farnborough, UK', region: 'UK', heat: 2, url: 'https://www.baesystems.com',
    need: 'Hybrid-electric drive for armoured vehicles, electric power for uncrewed systems, and marine batteries.', signals: ['UK SDR 2025 uplift to uncrewed systems'] },
  { id: 'rheinmetall', name: 'Rheinmetall', sector: 'Defence', hq: 'Düsseldorf, Germany', region: 'Europe', heat: 2, url: 'https://www.rheinmetall.com',
    need: 'Vehicle electrification, soldier power and drones; growing European production.', signals: ['Rapid capacity expansion (2025–26)'] },
  { id: 'ukmod', name: 'UK Ministry of Defence (DE&S, Dstl)', sector: 'Defence', hq: 'Bristol and Salisbury, UK', region: 'UK', heat: 3, url: 'https://www.gov.uk/government/organisations/ministry-of-defence',
    need: 'Drone and uncrewed systems at scale after the 2025 Strategic Defence Review; battery standardisation and assurance.', signals: ['SDR 2025: uncrewed and autonomous systems priority'] },
  { id: 'diu', name: 'US DoD (DIU, Army, AFWERX)', sector: 'Defence', hq: 'Washington DC, USA', region: 'North America', heat: 3, url: 'https://www.diu.mil',
    need: 'Drone dominance push requires non-Chinese, qualified cells for small UAS at volume.', signals: ['2025 memo directing mass procurement of small drones'] },

  // Energy storage
  { id: 'fluence', name: 'Fluence', sector: 'Energy storage', hq: 'Arlington, USA', region: 'North America', heat: 2, url: 'https://fluenceenergy.com',
    need: 'Multi-supplier LFP cell sourcing incl. US-made cells; degradation and warranty modelling.', signals: ['US domestic-content cell sourcing'] },
  { id: 'zenobe', name: 'Zenobē', sector: 'Energy storage', hq: 'London, UK', region: 'UK', heat: 2, url: 'https://www.zenobe.com',
    need: 'Grid-scale BESS and fleet batteries; second-life and degradation forecasting.', signals: ['Large UK and Australia BESS pipeline'] },
  { id: 'wartsila', name: 'Wärtsilä Energy Storage', sector: 'Energy storage', hq: 'Helsinki, Finland', region: 'Europe', heat: 1, url: 'https://www.wartsila.com/energy',
    need: 'Cell-agnostic integration; supplier comparison and lifetime modelling.', signals: ['Strategic review of storage business'] },

  // Marine, rail and off-highway
  { id: 'jcb', name: 'JCB', sector: 'Marine, rail & off-highway', hq: 'Rocester, UK', region: 'UK', heat: 1, url: 'https://www.jcb.com',
    need: 'Electric compact equipment alongside hydrogen engines; duty-cycle battery sizing.', signals: ['E-TECH range expansion'] },
  { id: 'volvoce', name: 'Volvo Construction Equipment', sector: 'Marine, rail & off-highway', hq: 'Gothenburg, Sweden', region: 'Europe', heat: 1, url: 'https://www.volvoce.com',
    need: 'Electric machines; cell sourcing alongside the Volvo Group battery plant.', signals: ['Volvo Group battery plant in Mariestad'] },

  // Robotics
  { id: 'figure', name: 'Figure AI', sector: 'Robotics', hq: 'San Jose, USA', region: 'North America', heat: 2, url: 'https://www.figure.ai',
    need: 'Humanoid robot packs: runtime, fast charge and safety in a small volume.', signals: ['Figure 03 with in-house battery (2025)'] },
  { id: 'agility', name: 'Agility Robotics', sector: 'Robotics', hq: 'Salem, Oregon, USA', region: 'North America', heat: 1, url: 'https://www.agilityrobotics.com',
    need: 'Digit humanoid in warehouses; duty-cycle life and charging.', signals: ['Commercial deployments with logistics firms'] },

  // Motorsport
  { id: 'f1pu', name: 'F1 power-unit makers (2026 regulations)', sector: 'Motorsport', hq: 'UK and Europe', region: 'UK', heat: 1, url: 'https://www.formula1.com',
    need: '2026 rules raise electrical power to about 350 kW, so high-power cell selection matters more.', signals: ['New PU entrants: Audi, Red Bull Ford'] },
];

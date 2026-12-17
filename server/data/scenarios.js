// Історичні сценарії. Кожен сценарій задає стартову дату, власників територій,
// параметри держав, союзи, санкції та війни. Решта даних генерується з бази nations.js.

const NATO = ['USA', 'CAN', 'GBR', 'FRA', 'DEU', 'ITA', 'ESP', 'PRT', 'NLD', 'BEL', 'LUX', 'DNK', 'NOR', 'ISL',
  'POL', 'CZE', 'SVK', 'HUN', 'ROU', 'BGR', 'GRC', 'TUR', 'ALB', 'HRV', 'SVN', 'MNE', 'MKD', 'EST', 'LVA',
  'LTU', 'FIN', 'SWE'];
const EU = ['FRA', 'DEU', 'ITA', 'ESP', 'PRT', 'NLD', 'BEL', 'LUX', 'DNK', 'IRL', 'AUT', 'POL', 'CZE', 'SVK',
  'HUN', 'ROU', 'BGR', 'GRC', 'HRV', 'SVN', 'EST', 'LVA', 'LTU', 'FIN', 'SWE', 'CYP'];

export const SCENARIOS = {
  modern: {
    id: 'modern',
    name: 'Сучасний світ — 2026',
    description: 'Багатополярний світ: війна в Україні, напруга навколо Тайваню, енергетичні та торговельні війни. Кожна держава переслідує власні інтереси.',
    start: { year: 2026, month: 1 },
    ownership: {},
    nations: {
      USA: { army: 1330, navy: 100, milSpend: 0.034, nuclear: true },
      CHN: { army: 2035, navy: 70, milSpend: 0.017, nuclear: true },
      RUS: { army: 1300, navy: 35, milSpend: 0.07, nuclear: true, warExhaustion: 35 },
      UKR: { army: 880, navy: 3, milSpend: 0.26, warExhaustion: 55, debtRatio: 0.9 },
      IND: { army: 1460, navy: 35, milSpend: 0.024, nuclear: true },
      GBR: { army: 140, navy: 35, milSpend: 0.024, nuclear: true },
      FRA: { army: 200, navy: 30, milSpend: 0.021, nuclear: true },
      PAK: { army: 650, milSpend: 0.03, nuclear: true },
      ISR: { army: 170, milSpend: 0.08, nuclear: true },
      PRK: { army: 1200, milSpend: 0.2, nuclear: true },
      KOR: { army: 500, navy: 15, milSpend: 0.028 },
      TUR: { army: 425, navy: 15, milSpend: 0.021 },
      IRN: { army: 610, milSpend: 0.025 },
      JPN: { army: 247, navy: 30, milSpend: 0.016 },
      DEU: { army: 182, milSpend: 0.021 },
      POL: { army: 200, milSpend: 0.042 },
      TWN: { army: 170, navy: 10, milSpend: 0.025 },
      SAU: { army: 257, milSpend: 0.07 },
      EGY: { army: 440, milSpend: 0.012 },
    },
    treaties: [
      { type: 'alliance', name: 'НАТО', members: NATO },
      { type: 'alliance', name: 'ОДКБ', members: ['RUS', 'BLR', 'KAZ', 'KGZ', 'TJK'] },
      { type: 'trade', name: 'Європейський Союз', members: EU },
      { type: 'trade', name: 'USMCA', members: ['USA', 'CAN', 'MEX'] },
      { type: 'trade', name: 'Меркосур', members: ['BRA', 'ARG', 'URY', 'PRY'] },
      { type: 'alliance', name: 'Договір США—Японія', members: ['USA', 'JPN'] },
      { type: 'alliance', name: 'Договір США—Південна Корея', members: ['USA', 'KOR'] },
      { type: 'alliance', name: 'AUKUS', members: ['USA', 'GBR', 'AUS'] },
      { type: 'alliance', name: 'Союз КНДР—Росія', members: ['PRK', 'RUS'] },
      { type: 'trade', name: 'Китай—Росія', members: ['CHN', 'RUS'] },
      ...['USA', 'GBR', 'FRA', 'DEU', 'ITA', 'CAN', 'JPN', 'POL', 'AUS'].map((s) => ({ type: 'sanctions', members: [s, 'RUS'] })),
      { type: 'sanctions', members: ['USA', 'IRN'] },
      { type: 'sanctions', members: ['USA', 'PRK'] },
      { type: 'sanctions', members: ['USA', 'CUB'] },
      { type: 'sanctions', members: ['USA', 'VEN'] },
    ],
    relations: [
      ['RUS', 'UKR', -95], ['CHN', 'TWN', -70], ['USA', 'CHN', -35], ['ISR', 'IRN', -90], ['IND', 'PAK', -65],
      ['KOR', 'PRK', -80], ['USA', 'IRN', -75], ['ARM', 'AZE', -50], ['CHN', 'RUS', 55], ['USA', 'UKR', 40],
      ['GBR', 'UKR', 70], ['POL', 'UKR', 60], ['USA', 'ISR', 70], ['SAU', 'IRN', -40], ['CHN', 'IND', -25],
      ['CHN', 'PAK', 60], ['RUS', 'IRN', 50], ['VEN', 'USA', -60], ['CUB', 'USA', -55], ['DEU', 'UKR', 55],
      ['FRA', 'UKR', 55], ['BLR', 'RUS', 85], ['JPN', 'CHN', -30], ['USA', 'TWN', 50], ['MAR', 'DZA', -45],
    ],
    claims: [['CHN', 'TWN'], ['RUS', 'UKR'], ['RUS', 'GEO'], ['VEN', 'GUY'], ['AZE', 'ARM']],
    wars: [{ name: 'Російсько-українська війна', attackers: ['RUS'], defenders: ['UKR'], score: 6, front: { territory: 'UKR', side: 'attackers', progress: 19 } }],
  },

  ww2: {
    id: 'ww2',
    name: 'Напередодні бурі — 1936',
    description: 'Колоніальні імперії, тоталітарні режими та Велика депресія. Світ на шляху до глобальної війни — чи можна її змінити?',
    start: { year: 1936, month: 3 },
    popScale: 0.36,
    gdpPerCapita: { Europe: 4.5, Americas: 3.2, Asia: 0.8, Africa: 0.6, Oceania: 5, Antarctic: 1 },
    ownership: {
      // СРСР
      UKR: 'RUS', BLR: 'RUS', KAZ: 'RUS', UZB: 'RUS', TKM: 'RUS', KGZ: 'RUS', TJK: 'RUS', GEO: 'RUS', ARM: 'RUS', AZE: 'RUS',
      // Британська імперія
      IND: 'GBR', PAK: 'GBR', BGD: 'GBR', MMR: 'GBR', LKA: 'GBR', SDN: 'GBR', SSD: 'GBR', KEN: 'GBR', UGA: 'GBR', TZA: 'GBR',
      ZMB: 'GBR', ZWE: 'GBR', MWI: 'GBR', NGA: 'GBR', GHA: 'GBR', SLE: 'GBR', GMB: 'GBR', BWA: 'GBR', LSO: 'GBR', SWZ: 'GBR',
      ISR: 'GBR', PSE: 'GBR', JOR: 'GBR', MYS: 'GBR', BRN: 'GBR', CYP: 'GBR', NCY: 'GBR', KWT: 'GBR', ARE: 'GBR', QAT: 'GBR',
      SML: 'GBR', BLZ: 'GBR', GUY: 'GBR', JAM: 'GBR', TTO: 'GBR', BHS: 'GBR', SLB: 'GBR', FJI: 'GBR', IRL: 'GBR',
      // Французька імперія
      DZA: 'FRA', MAR: 'FRA', TUN: 'FRA', SEN: 'FRA', MLI: 'FRA', MRT: 'FRA', NER: 'FRA', TCD: 'FRA', BFA: 'FRA', GIN: 'FRA',
      CIV: 'FRA', BEN: 'FRA', TGO: 'FRA', CMR: 'FRA', GAB: 'FRA', COG: 'FRA', CAF: 'FRA', MDG: 'FRA', VNM: 'FRA', LAO: 'FRA',
      KHM: 'FRA', SYR: 'FRA', LBN: 'FRA', DJI: 'FRA', VUT: 'FRA',
      // Італія
      LBY: 'ITA', ERI: 'ITA', SOM: 'ITA', ETH: 'ITA',
      // Інші імперії
      COD: 'BEL', RWA: 'BEL', BDI: 'BEL', AGO: 'PRT', MOZ: 'PRT', GNB: 'PRT', TLS: 'PRT', ESH: 'ESP', GNQ: 'ESP',
      IDN: 'NLD', SUR: 'NLD', KOR: 'JPN', PRK: 'JPN', TWN: 'JPN', PHL: 'USA', NAM: 'ZAF', PNG: 'AUS', ISL: 'DNK',
      // Об'єднані держави
      SVK: 'CZE', HRV: 'SRB', SVN: 'SRB', BIH: 'SRB', MNE: 'SRB', MKD: 'SRB', XKX: 'SRB', MDA: 'ROU', BTN: 'GBR',
    },
    nations: {
      DEU: { name: 'Третій Рейх', gov: 'F', leader: { name: 'Адольф Гітлер', title: 'Фюрер', traits: ['реваншист', 'експансіоніст', 'фанатик'] }, gdp: 330, army: 1000, milSpend: 0.12, tech: 6.2 },
      RUS: { name: 'СРСР', gov: 'C', leader: { name: 'Йосип Сталін', title: 'Генеральний секретар', traits: ['параноїдальний', 'прагматичний', 'безжальний'] }, gdp: 380, army: 1300, milSpend: 0.1, tech: 5 },
      GBR: { name: 'Британська імперія', gov: 'K', leader: { name: 'Стенлі Болдвін', title: "Прем'єр-міністр", traits: ['обережний', 'миротворець', 'імперіаліст'] }, gdp: 290, army: 400, navy: 100, milSpend: 0.04, tech: 6 },
      FRA: { name: 'Французька республіка', gov: 'D', leader: { name: 'Альбер Сарро', title: 'Голова уряду', traits: ['оборонний', 'нестабільний', 'колоніаліст'] }, gdp: 200, army: 650, navy: 50, milSpend: 0.05, tech: 5.8 },
      ITA: { name: 'Королівство Італія', gov: 'F', leader: { name: 'Беніто Муссоліні', title: 'Дуче', traits: ['марнославний', 'експансіоніст', 'опортуніст'] }, gdp: 140, army: 800, navy: 40, milSpend: 0.09, tech: 4.8 },
      JPN: { name: 'Японська імперія', gov: 'F', leader: { name: 'Імператор Хірохіто', title: 'Імператор', traits: ['мілітарист', 'експансіоніст', 'традиціоналіст'] }, gdp: 200, army: 600, navy: 80, milSpend: 0.14, tech: 5.3 },
      USA: { gov: 'P', leader: { name: 'Франклін Д. Рузвельт', title: 'Президент', traits: ['реформатор', 'ізоляціоніст (вимушено)', 'харизматичний'] }, gdp: 880, army: 200, navy: 90, milSpend: 0.015, tech: 6.5 },
      CHN: { name: 'Китайська Республіка', gov: 'A', leader: { name: 'Чан Кайші', title: 'Генералісимус', traits: ['націоналіст', 'антикомуніст', 'обережний'] }, gdp: 300, army: 1700, milSpend: 0.05, tech: 2.5 },
      ESP: { name: 'Іспанська республіка', gov: 'D', leader: { name: 'Мануель Асанья', title: 'Президент', traits: ['лівий республіканець', 'ідеаліст', 'під тиском'] }, gdp: 60, army: 150, stability: 25, tech: 4 },
      POL: { name: 'Друга Річ Посполита', gov: 'A', leader: { name: 'Едвард Ридз-Сміглий', title: 'Маршал', traits: ['націоналіст', 'антирадянський', 'гордий'] }, gdp: 70, army: 300, tech: 4.2 },
      CZE: { name: 'Чехословаччина', gov: 'D', leader: { name: 'Едвард Бенеш', title: 'Президент', traits: ['демократ', 'дипломат', 'фортечний'] }, gdp: 40, army: 200, tech: 5.2 },
      SRB: { name: 'Королівство Югославія', gov: 'K', leader: { name: 'Мілан Стоядинович', title: "Прем'єр-міністр", traits: ['прагматик', 'германофіл', 'обережний'] } },
      TUR: { leader: { name: 'Мустафа Кемаль Ататюрк', title: 'Президент', traits: ['модернізатор', 'нейтраліст', 'рішучий'] }, gov: 'A' },
      HUN: { name: 'Королівство Угорщина', gov: 'A', leader: { name: 'Міклош Горті', title: 'Регент', traits: ['ревізіоніст', 'консерватор', 'антикомуніст'] } },
      ROU: { name: 'Королівство Румунія', gov: 'K', leader: { name: 'Король Кароль II', title: 'Король', traits: ['інтриган', 'авторитарний', 'балансир'] } },
      FIN: { leader: { name: 'Пер Евінд Свінгувуд', title: 'Президент', traits: ['антирадянський', 'стійкий', 'консерватор'] } },
      ETH: { name: 'Ефіопська імперія' },
      IRN: { name: 'Імператорська Держава Іран', gov: 'M', leader: { name: 'Реза Шах Пехлеві', title: 'Шах', traits: ['модернізатор', 'авторитарний', 'нейтраліст'] } },
      SAU: { leader: { name: 'Абдул-Азіз ібн Сауд', title: 'Король', traits: ['засновник', 'обережний', 'традиціоналіст'] } },
      MNG: { name: 'Монгольська Народна Республіка', gov: 'C' },
      CAN: { name: 'Домініон Канада', gov: 'K' }, AUS: { name: 'Австралійський Союз', gov: 'K' }, NZL: { name: 'Домініон Нова Зеландія', gov: 'K' },
      ZAF: { name: 'Південно-Африканський Союз', gov: 'K' }, EGY: { name: 'Королівство Єгипет', gov: 'K' }, IRQ: { name: 'Королівство Ірак', gov: 'K' },
      THA: { name: 'Сіам', gov: 'K' }, AFG: { name: 'Королівство Афганістан', gov: 'M' }, BGR: { name: 'Царство Болгарія', gov: 'K' },
      GRC: { name: 'Королівство Греція', gov: 'A' }, ALB: { name: 'Королівство Албанія', gov: 'M' }, YEM: { name: 'Єменське королівство', gov: 'M' },
      OMN: { name: 'Султанат Маскат і Оман', gov: 'M' }, NPL: { name: 'Королівство Непал', gov: 'M' }, LBR: { gov: 'A' },
    },
    // Держави, яких у сценарії не існує як незалежних (їхні території належать іншим) — визначаються автоматично через ownership.
    treaties: [
      { type: 'alliance', name: 'Франко-радянський пакт', members: ['FRA', 'RUS'] },
      { type: 'alliance', name: 'Мала Антанта', members: ['CZE', 'ROU', 'SRB'] },
      { type: 'alliance', name: 'Франко-чехословацький союз', members: ['FRA', 'CZE'] },
      { type: 'alliance', name: 'Франко-польський союз', members: ['FRA', 'POL'] },
      { type: 'trade', name: 'Імперська преференція', members: ['GBR', 'CAN', 'AUS', 'NZL', 'ZAF'] },
      { type: 'sanctions', members: ['GBR', 'ITA'] },
      { type: 'sanctions', members: ['FRA', 'ITA'] },
    ],
    relations: [
      ['DEU', 'RUS', -60], ['DEU', 'FRA', -50], ['DEU', 'POL', -20], ['DEU', 'CZE', -45], ['DEU', 'ITA', 30],
      ['DEU', 'JPN', 40], ['JPN', 'CHN', -85], ['JPN', 'RUS', -50], ['JPN', 'USA', -30], ['GBR', 'FRA', 60],
      ['GBR', 'USA', 50], ['ITA', 'GBR', -30], ['ITA', 'FRA', -25], ['RUS', 'POL', -40], ['HUN', 'CZE', -50],
      ['HUN', 'ROU', -50], ['HUN', 'DEU', 30], ['RUS', 'FIN', -40], ['CHN', 'RUS', -10], ['USA', 'CAN', 70],
    ],
    wars: [],
    claims: [['DEU', 'AUT'], ['DEU', 'CZE'], ['DEU', 'LTU'], ['DEU', 'POL'], ['DEU', 'FRA'], ['ITA', 'ALB'], ['ITA', 'GRC'], ['JPN', 'CHN'], ['RUS', 'FIN'],
      ['RUS', 'POL'], ['RUS', 'EST'], ['RUS', 'LVA'], ['RUS', 'LTU'], ['RUS', 'ROU'], ['HUN', 'CZE'], ['HUN', 'ROU'], ['BGR', 'ROU']],
  },
};

export function listScenarios() {
  return Object.values(SCENARIOS).map(({ id, name, description, start }) => ({ id, name, description, start }));
}

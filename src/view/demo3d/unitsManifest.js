// Extracted Read-Only from C:\Project\seraya-zona\src\core\config.js & src\i18n.js
// Contains all 19 firing combat units (damage > 0, range > 0) ordered by priority.

export const UNITS_MANIFEST = Object.freeze([
  {
    id: 'mor',
    nameRu: 'Миномёт 82мм',
    category: 'artillery',
    weaponRu: '82-мм миномёт 2Б14 «Поднос», осколочно-фугасная мина',
    warhead: 'he_area',
    damage: 38,
    range: 7,
    aoe: 1,
    chassis: 'foot',
    duration: 3.6
  },
  {
    id: 'fpv_fiber',
    nameRu: 'FPV (Оптоволокно)',
    category: 'drone',
    weaponRu: '10" ударный FPV-квадрокоптер на оптоволокне + ПГ-7ВЛ',
    warhead: 'top_attack',
    damage: 72,
    range: 4,
    aoe: 0,
    chassis: 'uav_crew',
    duration: 3.8
  },
  {
    id: 'tnk',
    nameRu: 'Танк',
    category: 'armor',
    weaponRu: '125-мм гладкоствольная пушка 2А46М-5 + ДЗ «Реликт»',
    warhead: 'kinetic',
    damage: 74,
    range: 5,
    aoe: 0,
    chassis: 'tracked',
    duration: 3.5
  },
  {
    id: 'ass',
    nameRu: 'Штурмовая группа',
    category: 'infantry',
    weaponRu: 'АК-12 с коллиматором, ДТК, тактическим ремнём и ГП-25',
    warhead: 'small_arms',
    damage: 36,
    range: 2,
    aoe: 0,
    chassis: 'foot',
    duration: 3.1
  },
  {
    id: 'apc',
    nameRu: 'БТР-82 / БМП',
    category: 'armor',
    weaponRu: '30-мм автоматическая пушка 2А72 + 7.62-мм ПКТМ',
    warhead: 'kinetic',
    damage: 38,
    range: 4,
    aoe: 0,
    chassis: 'wheeled',
    duration: 3.2
  },
  {
    id: 'mrl',
    nameRu: 'РСЗО',
    category: 'artillery',
    weaponRu: '122-мм 40-ствольная реактивная система БМ-21 «Град»',
    warhead: 'he_area',
    damage: 38,
    range: 8,
    aoe: 2,
    chassis: 'wheeled',
    duration: 3.8
  },
  {
    id: 'atg',
    nameRu: 'Расчёт ПТРК',
    category: 'infantry',
    weaponRu: 'ПТРК 9М133 «Корнет» на треноге с тепловизором 1ПН79',
    warhead: 'kinetic',
    damage: 72,
    range: 6,
    aoe: 0,
    chassis: 'foot',
    duration: 3.5
  },
  {
    id: 'par',
    nameRu: 'Десант (Снайпер)',
    category: 'infantry',
    weaponRu: '7.62-мм снайперская винтовка СВД-С с оптикой ПСО-1М2 и ПБС',
    warhead: 'small_arms',
    damage: 28,
    range: 3,
    aoe: 0,
    chassis: 'foot',
    duration: 3.2
  },
  {
    id: 'inf',
    nameRu: 'Пехота',
    category: 'infantry',
    weaponRu: 'АК-74М и ручной пулемёт ПКП «Печенег» на сошках за бруствером',
    warhead: 'small_arms',
    damage: 22,
    range: 3,
    aoe: 0,
    chassis: 'foot',
    duration: 3.0
  },
  {
    id: 'tec',
    nameRu: 'Багги с ЗПУ',
    category: 'armor',
    weaponRu: 'Тактический багги с 12.7-мм «Корд» / ЗПУ на кольцевой турели',
    warhead: 'small_arms',
    damage: 26,
    range: 4,
    aoe: 0,
    chassis: 'wheeled',
    duration: 3.1
  },
  {
    id: 'fpv',
    nameRu: 'FPV-дроны (Радио)',
    category: 'drone',
    weaponRu: '7" радиоуправляемый FPV-камикадзе с кумулятивным зарядом',
    warhead: 'top_attack',
    damage: 64,
    range: 6,
    aoe: 0,
    chassis: 'uav_crew',
    duration: 3.6
  },
  {
    id: 'bmb',
    nameRu: 'Дрон-бомбер',
    category: 'drone',
    weaponRu: 'Тяжёлый гексакоптер-бомбардировщик с револьверным сбросом мин',
    warhead: 'top_attack',
    damage: 54,
    range: 5,
    aoe: 0,
    chassis: 'uav_crew',
    duration: 3.6
  },
  {
    id: 'aid',
    nameRu: 'Дрон с ИИ',
    category: 'drone',
    weaponRu: 'Барражирующий боеприпас с X-крылом и оптическим ИИ-захватом',
    warhead: 'top_attack',
    damage: 62,
    range: 6,
    aoe: 0,
    chassis: 'uav_crew',
    duration: 3.7
  },
  {
    id: 'eng',
    nameRu: 'Сапёрная группа',
    category: 'infantry',
    weaponRu: 'РПГ-7В2 с тандемной гранатой ПГ-7ВР и сапёрный комплект',
    warhead: 'small_arms',
    damage: 18,
    range: 2,
    aoe: 0,
    chassis: 'foot',
    duration: 3.2
  },
  {
    id: 'hel',
    nameRu: 'Ударный вертолёт',
    category: 'air',
    weaponRu: 'Соосный ударный вертолёт с 30-мм 2А42, НАР С-8 и ПТУР «Вихрь»',
    warhead: 'kinetic',
    damage: 55,
    range: 5,
    aoe: 0,
    chassis: 'air_low',
    duration: 3.6
  },
  {
    id: 'crm',
    nameRu: 'Крылатая ракета',
    category: 'strike',
    weaponRu: 'Маловысотная крылатая ракета с ТРДД и раскладным крылом',
    warhead: 'top_attack',
    damage: 125,
    range: 99,
    aoe: 0,
    chassis: 'air_high',
    duration: 3.5
  },
  {
    id: 'bal',
    nameRu: 'Баллистическая ракета',
    category: 'strike',
    weaponRu: 'ОТРК с вертикальным пуском квазибаллистической ракеты 9М723',
    warhead: 'he_area',
    damage: 155,
    range: 99,
    aoe: 2,
    chassis: 'air_high',
    duration: 3.9
  },
  {
    id: 'sbm',
    nameRu: 'Стратег. бомбардировщик',
    category: 'strike',
    weaponRu: 'Высотный носитель серии планирующих авиабомб ФАБ-500 УМПК',
    warhead: 'he_area',
    damage: 105,
    range: 99,
    aoe: 3,
    chassis: 'air_high',
    duration: 3.8
  },
  {
    id: 'usv',
    nameRu: 'Безэкипажный катер',
    category: 'naval',
    weaponRu: 'Ударный БЭК с водомётом, спутниковым терминалом и БЧ 300 кг',
    warhead: 'top_attack',
    damage: 95,
    range: 4,
    aoe: 0,
    chassis: 'naval',
    duration: 3.5
  }
]);

export const UNITS_BY_ID = Object.freeze(
  Object.fromEntries(UNITS_MANIFEST.map((u) => [u.id, u]))
);

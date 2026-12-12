// Generates the demo import files and EXPECTED.md. Deterministic: same output on every run.
//   node demo/generate.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';

const dir = new URL('.', import.meta.url);
const FIXED = new Date(Date.UTC(2026, 0, 15, 9, 0, 0));
// exceljs zips with jszip, which stamps every entry with the current time unless a default is set.
createRequire(import.meta.url)('jszip').defaults.date = FIXED;

const seedData = JSON.parse(readFileSync(new URL('seed-data.json', dir), 'utf8'));
const seededNames = new Set(seedData.accounts.map((a) => a.Name));
const uniqueSeeded = [...seededNames].filter((n) => seedData.accounts.filter((a) => a.Name === n).length === 1);

// ---------------------------------------------------------------- random helpers (mulberry32)
let state = 20261208;
function rand() {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (min, max) => min + Math.floor(rand() * (max - min + 1));
const pick = (list) => list[Math.floor(rand() * list.length)];
const digits = (n) => Array.from({ length: n }, () => int(0, 9)).join('');
const slug = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const utcDate = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const dmy = (d) =>
  `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
function uniqueValue(used, make) {
  for (;;) {
    const v = make();
    if (!used.has(v)) {
      used.add(v);
      return v;
    }
  }
}

// ---------------------------------------------------------------- reference data
// province -> [phone area code, [city, postcode]...]
const PROVINCES = {
  Antwerpen: ['3', [['Antwerpen', '2000'], ['Mechelen', '2800'], ['Turnhout', '2300'], ['Lier', '2500'], ['Geel', '2440']]],
  Limburg: ['11', [['Hasselt', '3500'], ['Genk', '3600'], ['Sint-Truiden', '3800'], ['Tongeren', '3700'], ['Lommel', '3920']]],
  'Oost-Vlaanderen': ['9', [['Gent', '9000'], ['Aalst', '9300'], ['Sint-Niklaas', '9100'], ['Dendermonde', '9200'], ['Oudenaarde', '9700']]],
  'Vlaams-Brabant': ['16', [['Leuven', '3000'], ['Vilvoorde', '1800'], ['Halle', '1500'], ['Tienen', '3300'], ['Aarschot', '3200']]],
  'West-Vlaanderen': ['50', [['Brugge', '8000'], ['Kortrijk', '8500'], ['Oostende', '8400'], ['Roeselare', '8800'], ['Ieper', '8900']]],
  Henegouwen: ['71', [['Charleroi', '6000'], ['Mons', '7000'], ['Tournai', '7500'], ['La Louvière', '7100'], ['Mouscron', '7700']]],
  Luik: ['4', [['Liège', '4000'], ['Verviers', '4800'], ['Seraing', '4100'], ['Huy', '4500'], ['Spa', '4900']]],
  Luxemburg: ['63', [['Arlon', '6700'], ['Bastogne', '6600'], ['Marche-en-Famenne', '6900'], ['Libramont', '6800']]],
  Namen: ['81', [['Namur', '5000'], ['Dinant', '5500'], ['Gembloux', '5030'], ['Ciney', '5590']]],
  'Waals-Brabant': ['10', [['Wavre', '1300'], ['Nivelles', '1400'], ['Ottignies', '1340'], ['Waterloo', '1410']]],
  Brussel: ['2', [['Brussel', '1000'], ['Elsene', '1050'], ['Schaarbeek', '1030'], ['Anderlecht', '1070'], ['Etterbeek', '1040'], ['Ukkel', '1180']]],
};
const REGIONS = {
  Vlaanderen: ['Antwerpen', 'Limburg', 'Oost-Vlaanderen', 'Vlaams-Brabant', 'West-Vlaanderen'],
  Wallonië: ['Henegouwen', 'Luik', 'Luxemburg', 'Namen', 'Waals-Brabant'],
  Brussel: ['Brussel'],
};
const NL_CITIES = [['Breda', '4811 AB', '76'], ['Eindhoven', '5611 AA', '40'], ['Maastricht', '6211 AB', '43'], ['Tilburg', '5038 AA', '13']];
const STREETS = {
  nl: ['Kerkstraat', 'Stationsstraat', 'Dorpsstraat', 'Molenstraat', 'Nieuwstraat', 'Kapelstraat', 'Schoolstraat', 'Industrieweg', 'Leopoldlaan', 'Brugstraat', 'Grote Markt', 'Ambachtenlaan'],
  fr: ['Rue de la Station', "Rue de l'Église", 'Chaussée de Bruxelles', 'Rue du Moulin', 'Avenue des Combattants', 'Place communale', 'Rue Haute', 'Rue des Écoles', 'Rue de la Gare', 'Zoning industriel'],
};
const SURNAMES = {
  nl: ['Peeters', 'Maes', 'Jacobs', 'Mertens', 'Willems', 'Claes', 'Goossens', 'Wouters', 'Hermans', 'Van den Bossche', 'De Vos', 'Van Damme', 'Pauwels', 'Lemmens', 'Coppens', 'Verhoeven', 'Smets', 'Aerts', 'Hendrickx', 'De Backer', 'Bogaert', 'Stevens', 'Verbruggen', 'Segers', 'Claeys', 'Van Acker', 'Martens', 'Cools', 'Thys', 'Huysmans', 'Bosmans', 'Vandenberghe', 'Desmedt', 'Wuyts', 'Michiels', 'Van Hoof', 'Dierckx', 'Geerts', 'Verlinden', 'Moens'],
  fr: ['Dubois', 'Lambert', 'Dupont', 'Martin', 'Simon', 'Laurent', 'Leroy', 'Lejeune', 'Renard', 'Leclercq', 'Mathieu', 'François', 'Collard', 'Fontaine', 'Denis', 'Lemaire', 'Gilles', 'Hubert', 'Bertrand', 'Henrard', 'Gérard', 'Piron', 'Masson', 'Delvaux', 'Charlier', 'Lecomte', 'Noël', 'Marchal', 'Thiry', 'Lefèbvre'],
};
const FIRST_NAMES = {
  nl: ['Jan', 'Pieter', 'Els', 'Sofie', 'Tom', 'Wim', 'Lieve', 'Koen', 'Katrien', 'Bart', 'Hilde', 'Joris', 'Lotte', 'Thomas', 'Emma', 'Lucas', 'Nina', 'Ruben', 'Femke', 'Jens', 'Lien', 'Stijn', 'Eline', 'Dirk', 'Griet', 'Maarten', 'Ilse', 'Kris', 'Veerle', 'Geert'],
  fr: ['Jean', 'Marie', 'Pierre', 'Sophie', 'Luc', 'Isabelle', 'Nicolas', 'Julie', 'Michel', 'Camille', 'Antoine', 'Céline', 'François', 'Nathalie', 'Olivier', 'Aurélie', 'Benoît', 'Valérie', 'Damien', 'Florence'],
};
// segment -> name prefixes per language
const PREFIXES = {
  Retail: { nl: ['Bakkerij', 'Slagerij', 'Kaashandel', 'Bloemenwinkel', 'Delicatessen', 'Chocolaterie'], fr: ['Boulangerie', 'Boucherie', 'Fromagerie', 'Fleuriste', 'Épicerie', 'Pâtisserie'] },
  Horeca: { nl: ['Brasserie', 'Eetcafé', 'Bistro', 'Taverne', 'Restaurant', 'Frituur', 'Tearoom'], fr: ['Brasserie', 'Restaurant', 'Taverne', 'Bistro', 'Friterie', 'Salon de thé'] },
  KMO: { nl: ['Drukkerij', 'Schrijnwerkerij', 'Garage', 'Bouwbedrijf', 'Installatiebedrijf', 'Koffiebranderij'], fr: ['Imprimerie', 'Menuiserie', 'Garage', 'Construction', 'Installations', 'Torréfaction'] },
  Grondstoffen: { nl: ['Meelfabriek', 'Molens', 'Zuivel', 'Graanhandel', 'Fruithandel'], fr: ['Moulins', 'Laiterie', 'Négoce', 'Céréales'] },
  Logistiek: { nl: ['Transport', 'Verpakkingen', 'Logistiek', 'Koeltransport'], fr: ['Transports', 'Logistique', 'Emballages'] },
};
// Overheid customers: institution + fictional place name
const PUBLIC = {
  nl: [['Woonzorgcentrum', 'Basisschool', 'Sporthal', 'Cultuurcentrum'], ['De Linde', 'Ter Beke', 'Het Anker', 'De Wingerd', 'Ter Heide', 'De Klaproos', 'Hof ter Molen', 'Het Klavertje']],
  fr: [['Maison de repos', 'École communale', 'Centre sportif', 'Centre culturel'], ['Les Tilleuls', 'Le Chêne', 'La Source', 'Les Hirondelles', 'Saint-Joseph', 'Le Verger']],
};
const LEGAL = { nl: ['BV', 'NV', 'CV'], fr: ['SRL', 'SA', 'SC'] };
const SITES = { nl: ['Hoofdzetel', 'Depot Noord', 'Winkel centrum', 'Atelier', 'Magazijn'], fr: ['Siège social', 'Dépôt', 'Magasin', 'Atelier'] };
const TITLES = {
  nl: ['Zaakvoerder', 'Boekhouder', 'Aankoper', 'Verkoopverantwoordelijke', 'Office manager', 'Chef-kok', 'Logistiek verantwoordelijke', 'Directeur', 'HR-verantwoordelijke', 'Bediende administratie'],
  fr: ['Gérant', 'Comptable', 'Responsable achats', 'Responsable commercial', 'Office manager', 'Chef de cuisine', 'Responsable logistique', 'Directeur', 'Responsable RH', 'Employée administrative'],
};

// ---------------------------------------------------------------- planted problems
const expected = [];
const plant = (file, row, column, check) => expected.push({ file, row, column, check });
// Rows are taken from a shuffled pool so that no two plants share a row.
function rowPicker(count) {
  const pool = Array.from({ length: count }, (_, i) => i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return (rows, test = () => true) => {
    const i = pool.findIndex((r) => test(rows[r]));
    return pool.splice(i, 1)[0];
  };
}
const excelRow = (index) => index + 2; // header is row 1

// ---------------------------------------------------------------- klanten.xlsx
const KLANTEN = 'klanten.xlsx';
const usedSlugs = new Set([...seededNames].map(slug));
const usedPhones = new Set();
const klanten = [];
for (let i = 0; i < 300; i++) {
  const r = rand();
  const regio = r < 0.6 ? 'Vlaanderen' : r < 0.88 ? 'Wallonië' : 'Brussel';
  const provincie = pick(REGIONS[regio]);
  const [area, cities] = PROVINCES[provincie];
  const [gemeente, postcode] = pick(cities);
  const lang = regio === 'Vlaanderen' ? 'nl' : regio === 'Wallonië' ? 'fr' : pick(['nl', 'fr']);
  const supplier = rand() < 0.15;
  const employees = pick([int(1, 9), int(10, 49), int(10, 49), int(50, 250)]);
  const segment = supplier ? pick(['Grondstoffen', 'Logistiek']) : rand() < 0.08 ? 'Overheid' : pick(['Retail', 'Horeca', 'KMO']);
  let naam;
  uniqueValue(usedSlugs, () => {
    if (segment === 'Overheid') naam = `${pick(PUBLIC[lang][0])} ${pick(PUBLIC[lang][1])} ${gemeente}`;
    else naam = `${pick(PREFIXES[segment][lang])} ${pick(SURNAMES[lang])}${rand() < 0.3 ? ' ' + pick(LEGAL[lang]) : ''}`;
    return slug(naam);
  });
  const phone = uniqueValue(usedPhones, () =>
    area.length === 1 ? `+32 ${area} ${digits(3)} ${digits(2)} ${digits(2)}` : `+32 ${area} ${digits(2)} ${digits(2)} ${digits(2)}`
  );
  klanten.push({
    Klantnummer: `K-${1001 + i}`,
    Naam: naam,
    Recordtype: supplier ? 'Leverancier' : 'Klant',
    Segment: segment,
    Regio: regio,
    Provincie: provincie,
    Straat: `${pick(STREETS[lang])} ${int(1, 180)}`,
    Postcode: postcode,
    Gemeente: gemeente,
    Land: 'Belgium',
    Telefoon: phone,
    Webiste: `www.${slug(naam)}.example.be`,
    'Algemeen e-mailadres': `info@${slug(naam)}.example.be`,
    Omzet: employees * int(80, 180) * 1000,
    Werknemers: employees,
    'Klant sinds': supplier ? null : utcDate(int(2005, 2025), int(1, 12), int(1, 28)),
    Moederbedrijf: null,
    Eigenaar: null,
    Vestiging: rand() < 0.2 ? pick(SITES[lang]) : null,
    lang,
  });
}

const take = rowPicker(klanten.length);
const isKlant = (row) => row.Recordtype === 'Klant';
const k = (test, column, value, check) => {
  const i = take(klanten, test);
  klanten[i][column] = value;
  if (check) plant(KLANTEN, excelRow(i), column, check);
  return i;
};

plant(KLANTEN, 1, 'Webiste', 'column.unknown');
for (let n = 3; n <= 7; n++) k(undefined, 'Klantnummer', `K-000${n}`, 'duplicate.unique');
for (let n = 0; n < 4; n++) k(isKlant, 'Recordtype', 'Customer'); // record type by DeveloperName: valid
for (const v of ['horeca', 'RETAIL', ' KMO ', 'overheid', 'Retail ', 'kmo']) k(isKlant, 'Segment', v, 'fix.picklist');
for (let n = 0; n < 2; n++) k(isKlant, 'Segment', 'Logistiek', 'picklist.recordType');
k((row) => row.Regio === 'Wallonië', 'Provincie', 'Antwerpen', 'picklist.dependent');
k((row) => row.Regio === 'Vlaanderen', 'Provincie', 'Luik', 'picklist.dependent');
for (let n = 0; n < 8; n++) k(undefined, 'Land', 'BE', 'fix.country');
for (let n = 0; n < 8; n++) k((row) => row.lang === 'nl', 'Land', 'België', 'fix.country');
for (let n = 0; n < 4; n++) k((row) => row.lang === 'fr', 'Land', 'Belgique', 'fix.country');
for (let n = 0; n < 3; n++) {
  const i = k((row) => row.lang === 'nl', 'Land', 'Nederland', 'fix.country');
  const [city, postcode, area] = NL_CITIES[n];
  Object.assign(klanten[i], { Regio: null, Provincie: null, Gemeente: city, Postcode: postcode });
  klanten[i].Telefoon = uniqueValue(usedPhones, () => `+31 ${area} ${digits(3)} ${digits(4)}`);
}
for (let n = 0; n < 3; n++) {
  const [a, b] = [take(klanten), take(klanten)].sort((x, y) => x - y);
  klanten[b]['Algemeen e-mailadres'] = klanten[a]['Algemeen e-mailadres'];
  plant(KLANTEN, excelRow(b), 'Algemeen e-mailadres', 'duplicate.file');
}
for (const v of ['1.250.000', '845.000,00', '2.375.000', '12.400.000', '96.500,00']) k(undefined, 'Omzet', v, 'fix.decimal');
for (let n = 0; n < 5; n++) k(isKlant, 'Klant sinds', dmy(utcDate(int(2008, 2023), int(1, 12), int(13, 28))), 'fix.date');
k(isKlant, 'Klant sinds', '31/02/2024', 'type.dateImpossible');
for (let n = 0; n < 3; n++) k(undefined, 'Moederbedrijf', 'Bakkerij Janssens', 'lookup.ambiguous');
for (let n = 0; n < 4; n++) k(undefined, 'Moederbedrijf', 'Groep Vermeulen');
for (let n = 0; n < 10; n++) k(undefined, 'Eigenaar', 'an.verstraete@example.com');
for (let n = 0; n < 3; n++) k(undefined, 'Eigenaar', 'piet.declercq@example.com', 'owner.inactive');
k(undefined, 'Vestiging', 'Productieatelier en centraal magazijn, ingang via de laadkade achteraan op het industrieterrein', 'type.tooLong');

// ---------------------------------------------------------------- contacten.xlsx
const CONTACTEN = 'contacten.xlsx';
const usedNames = new Set();
const usedMobiles = new Set();
const contacten = [];
for (let i = 0; i < 500; i++) {
  const lang = rand() < 0.65 ? 'nl' : 'fr';
  let first;
  let last;
  uniqueValue(usedNames, () => {
    first = pick(FIRST_NAMES[lang]);
    last = pick(SURNAMES[lang]);
    return `${first} ${last}`;
  });
  contacten.push({
    Voornaam: first,
    Achternaam: last,
    Functie: pick(TITLES[lang]),
    'E-mail': null,
    GSM: uniqueValue(usedMobiles, () => `+32 4${int(70, 99)} ${digits(2)} ${digits(2)} ${digits(2)}`),
    Bedrijf: pick(uniqueSeeded),
    Geboortedatum: utcDate(int(1958, 2001), int(1, 12), int(1, 28)),
  });
}

const takeC = rowPicker(contacten.length);
const c = (column, value, check) => {
  const i = takeC(contacten);
  contacten[i][column] = value;
  plant(CONTACTEN, excelRow(i), column, check);
};
for (let n = 0; n < 3; n++) c('Bedrijf', 'Bakkerij Janssens', 'lookup.ambiguous');
// e-mail addresses follow the (final) company of each contact
for (const row of contacten) row['E-mail'] = `${slug(row.Voornaam)}.${slug(row.Achternaam)}@${slug(row.Bedrijf)}.example.be`.replace(/-(?=[^@]*@)/g, '');
for (let n = 0; n < 4; n++) {
  const [a, b] = [takeC(contacten), takeC(contacten)].sort((x, y) => x - y);
  contacten[b]['E-mail'] = contacten[a]['E-mail'];
  plant(CONTACTEN, excelRow(b), 'E-mail', 'duplicate.file');
}
c(
  'Functie',
  'Verantwoordelijke aankoop van grondstoffen, verpakkingen en logistieke diensten voor alle winkels en ateliers in Vlaanderen, Wallonië en Brussel',
  'type.tooLong'
);
c(
  'Functie',
  'Responsable des achats de matières premières, des emballages et des services logistiques pour tous les magasins de Wallonie et de Bruxelles',
  'type.tooLong'
);

// ---------------------------------------------------------------- write files
const KLANTEN_COLUMNS = ['Klantnummer', 'Naam', 'Recordtype', 'Segment', 'Regio', 'Provincie', 'Straat', 'Postcode', 'Gemeente', 'Land', 'Telefoon', 'Webiste', 'Algemeen e-mailadres', 'Omzet', 'Werknemers', 'Klant sinds', 'Moederbedrijf', 'Eigenaar', 'Vestiging'];
const CONTACTEN_COLUMNS = ['Voornaam', 'Achternaam', 'Functie', 'E-mail', 'GSM', 'Bedrijf', 'Geboortedatum'];
const DATE_COLUMNS = ['Klant sinds', 'Geboortedatum'];

async function writeWorkbook(file, sheetName, columns, rows) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bakkerijgroep De Smet';
  wb.lastModifiedBy = 'Bakkerijgroep De Smet';
  wb.created = FIXED;
  wb.modified = FIXED;
  const ws = wb.addWorksheet(sheetName);
  ws.columns = columns.map((header) => ({
    header,
    key: header,
    width: Math.max(header.length + 2, 14),
    style: DATE_COLUMNS.includes(header) ? { numFmt: 'dd/mm/yyyy' } : {},
  }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const row of rows) ws.addRow(Object.fromEntries(columns.map((col) => [col, row[col] ?? null])));
  await wb.xlsx.writeFile(new URL(file, dir).pathname);
}

await writeWorkbook(KLANTEN, 'Klanten', KLANTEN_COLUMNS, klanten);
await writeWorkbook(CONTACTEN, 'Contacten', CONTACTEN_COLUMNS, contacten);

expected.sort((a, b) => a.file.localeCompare(b.file) || a.row - b.row || a.column.localeCompare(b.column));
const md = `# Demo files: expected problems

Generated by \`node demo/generate.mjs\`. Do not edit by hand.

The fictional client Bakkerijgroep De Smet sends two exports to load into Salesforce:

- \`klanten.xlsx\`: ${klanten.length} accounts (sheet "Klanten")
- \`contacten.xlsx\`: ${contacten.length} contacts (sheet "Contacten")

Run \`npm run demo\` after \`npm ci\` to reproduce the reports offline with the fixture org.
The account file has five unique customer numbers already in use. Insert excludes those rows.

## Optional Salesforce setup

Use an empty, disposable Developer Edition org with the alias \`demo\`. These setup commands
deploy metadata, assign a permission set, create accounts and create or update users.
The two checks only read the org. Local settings such as State and Country Picklists can change the findings.

\`\`\`sh
cd demo && sf project deploy start --target-org demo && cd ..
node demo/seed.mjs --target-org demo
sf import check --file demo/klanten.xlsx --sobject Account --target-org demo
sf import check --file demo/contacten.xlsx --sobject Contact --target-org demo
\`\`\`

The offline test expects exactly the findings below (${expected.length} cells) and nothing else.
Row is the Excel row number; the header is row 1.

| File | Row | Column | Check |
|---|---|---|---|
${expected.map((e) => `| ${e.file} | ${e.row} | ${e.column} | ${e.check} |`).join('\n')}
`;
writeFileSync(new URL('EXPECTED.md', dir), md);
console.log(`Wrote ${KLANTEN} (${klanten.length} rows), ${CONTACTEN} (${contacten.length} rows), EXPECTED.md (${expected.length} problems).`);

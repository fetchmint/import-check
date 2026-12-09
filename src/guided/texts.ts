import { fill, type Lang, type Params } from '../core/messages.js';

type Text = Record<Lang, string>;

/** Texts of guided mode, in the language of --lang. */
const TEXTS = {
  pickFile: { en: 'Which file do you want to check?', nl: 'Welk bestand wil je controleren?', fr: 'Quel fichier voulez-vous vérifier ?' },
  otherPath: { en: 'Other path…', nl: 'Ander pad…', fr: 'Autre chemin…' },
  typePath: { en: 'Path to the file (.xlsx or .csv):', nl: 'Pad naar het bestand (.xlsx of .csv):', fr: 'Chemin du fichier (.xlsx ou .csv) :' },
  fileNotFound: { en: 'No file at that path.', nl: 'Geen bestand op dat pad.', fr: 'Aucun fichier à cet emplacement.' },
  fileType: { en: 'Use an .xlsx or .csv file.', nl: 'Gebruik een .xlsx- of .csv-bestand.', fr: 'Utilisez un fichier .xlsx ou .csv.' },
  pickSheet: { en: 'Which sheet?', nl: 'Welk tabblad?', fr: 'Quelle feuille ?' },
  useMapping: {
    en: 'Use the saved mapping {file}?',
    nl: 'Het bewaarde mappingbestand {file} gebruiken?',
    fr: 'Utiliser le mapping enregistré {file} ?',
  },
  pickOrg: { en: 'Which org?', nl: 'Welke org?', fr: 'Quelle org ?' },
  defaultOrg: { en: 'default', nl: 'standaard', fr: 'par défaut' },
  expired: { en: 'expired', nl: 'verlopen', fr: 'expirée' },
  noOrgs: {
    en: 'You are not logged in to any org yet. Log in first, then run this command again:\n  sf org login web --alias <name>',
    nl: 'Je bent nog bij geen enkele org aangemeld. Meld je eerst aan en voer dit commando dan opnieuw uit:\n  sf org login web --alias <naam>',
    fr: 'Vous n’êtes connecté à aucune org. Connectez-vous d’abord, puis relancez cette commande :\n  sf org login web --alias <nom>',
  },
  pickObject: {
    en: 'Which object do you want to import into? (type to search)',
    nl: 'In welk object wil je importeren? (typ om te zoeken)',
    fr: 'Dans quel objet voulez-vous importer ? (tapez pour chercher)',
  },
  pickOperation: { en: 'What should the import do?', nl: 'Wat moet de import doen?', fr: 'Que doit faire l’import ?' },
  insert: { en: 'Insert: create new records', nl: 'Insert: nieuwe records aanmaken', fr: 'Insert : créer de nouveaux enregistrements' },
  update: {
    en: 'Update: change existing records, found by their Id',
    nl: 'Update: bestaande records wijzigen, gevonden op hun Id',
    fr: 'Update : modifier des enregistrements existants, trouvés par leur Id',
  },
  upsert: {
    en: 'Upsert: change existing records and create the rest, matched on a field',
    nl: 'Upsert: bestaande records wijzigen en de rest aanmaken, gekoppeld op een veld',
    fr: 'Upsert : modifier les enregistrements existants et créer les autres, rapprochés sur un champ',
  },
  updateOnId: { en: 'Update finds records by Id, so the file needs an Id column.', nl: 'Update zoekt records op Id, dus het bestand heeft een kolom Id nodig.', fr: 'Update trouve les enregistrements par Id ; le fichier doit avoir une colonne Id.' },
  pickMatch: {
    en: 'Which field identifies existing records? (type to search)',
    nl: 'Welk veld identificeert bestaande records? (typ om te zoeken)',
    fr: 'Quel champ identifie les enregistrements existants ? (tapez pour chercher)',
  },
  inFile: { en: 'in the file as "{header}"', nl: 'in het bestand als "{header}"', fr: 'dans le fichier comme « {header} »' },
  pickField: {
    en: 'Which field should column "{header}"{sample} go into? (type to search)',
    nl: 'In welk veld moet kolom "{header}"{sample}? (typ om te zoeken)',
    fr: 'Dans quel champ va la colonne « {header} »{sample} ? (tapez pour chercher)',
  },
  sample: { en: ' (for example "{value}")', nl: ' (bijvoorbeeld "{value}")', fr: ' (par exemple « {value} »)' },
  suggested: { en: 'suggested', nl: 'voorgesteld', fr: 'suggéré' },
  skip: { en: 'Skip this column', nl: 'Deze kolom overslaan', fr: 'Ignorer cette colonne' },
  pickMatchBy: {
    en: 'How are the values in "{header}" matched to a {object}?',
    nl: 'Hoe worden de waarden in "{header}" gekoppeld aan een {object}?',
    fr: 'Comment les valeurs de « {header} » sont-elles rapprochées d’un {object} ?',
  },
  byIdOrName: { en: 'By Salesforce ID or by name', nl: 'Op Salesforce-ID of op naam', fr: 'Par ID Salesforce ou par nom' },
  saveMapping: {
    en: 'Save this mapping for next time (as {file})?',
    nl: 'Deze mapping bewaren voor de volgende keer (als {file})?',
    fr: 'Enregistrer ce mapping pour la prochaine fois (sous {file}) ?',
  },
  replaceMapping: { en: '{file} already exists. Replace it?', nl: '{file} bestaat al. Vervangen?', fr: '{file} existe déjà. Le remplacer ?' },
  savedMapping: { en: 'Saved the mapping to {file}', nl: 'Mapping bewaard in {file}', fr: 'Mapping enregistré dans {file}' },
  notSaved: {
    en: 'Your column choices are not saved; --interactive asks for them again.',
    nl: 'Je kolomkeuzes zijn niet bewaard; met --interactive worden ze opnieuw gevraagd.',
    fr: 'Vos choix de colonnes ne sont pas enregistrés ; --interactive les redemande.',
  },
  rerun: {
    en: 'To run this check again without questions:',
    nl: 'Om deze controle opnieuw uit te voeren zonder vragen:',
    fr: 'Pour relancer cette vérification sans questions :',
  },
  yes: { en: 'Yes', nl: 'Ja', fr: 'Oui' },
  no: { en: 'No', nl: 'Nee', fr: 'Non' },
  yesOrNo: { en: 'Answer "{yes}" or "{no}".', nl: 'Antwoord "{yes}" of "{no}".', fr: 'Répondez « {yes} » ou « {no} ».' },
  openChecked: { en: 'Open {file} now?', nl: '{file} nu openen?', fr: 'Ouvrir {file} maintenant ?' },
  cantOpen: {
    en: 'Could not open {file}; open it from the folder yourself.',
    nl: 'Kon {file} niet openen; open het zelf vanuit de map.',
    fr: 'Impossible d’ouvrir {file} ; ouvrez-le vous-même depuis le dossier.',
  },
  cancelled: { en: 'Cancelled.', nl: 'Geannuleerd.', fr: 'Annulé.' },
} satisfies Record<string, Text>;

export type TextId = keyof typeof TEXTS;

export const say = (id: TextId, lang: Lang, params?: Params): string => fill(TEXTS[id][lang], params);

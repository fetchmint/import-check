export type Lang = 'en' | 'nl' | 'fr';
export type Severity = 'error' | 'warning' | 'fixed';
export type Params = Record<string, string | number>;

type Text = Record<Lang, string>;
type Check = { severity: Severity; title: Text; message: Text };

/**
 * Every check the tool can report, with its severity and its texts in English, Dutch and French.
 * `{name}` placeholders are filled from the issue's params.
 */
export const CHECKS = {
  'column.unknown': {
    severity: 'warning',
    title: { en: 'Unknown column', nl: 'Onbekende kolom', fr: 'Colonne inconnue' },
    message: {
      en: 'No field matches column "{header}", so it is ignored.{hint}',
      nl: 'Geen veld komt overeen met kolom "{header}", dus ze wordt genegeerd.{hint}',
      fr: 'Aucun champ ne correspond à la colonne « {header} » ; elle est ignorée.{hint}',
    },
  },
  'column.notWritable': {
    severity: 'warning',
    title: { en: 'Read-only field', nl: 'Alleen-lezen veld', fr: 'Champ en lecture seule' },
    message: {
      en: 'Field {field} cannot be set on {operation}, so this column is ignored.',
      nl: 'Veld {field} kan niet ingevuld worden bij {operation}, dus deze kolom wordt genegeerd.',
      fr: 'Le champ {field} ne peut pas être rempli lors d’un {operation} ; cette colonne est ignorée.',
    },
  },
  'column.duplicate': {
    severity: 'warning',
    title: { en: 'Duplicate column', nl: 'Dubbele kolom', fr: 'Colonne en double' },
    message: {
      en: 'Column "{other}" already maps to {field}, so this column is ignored.',
      nl: 'Kolom "{other}" wordt al gekoppeld aan {field}, dus deze kolom wordt genegeerd.',
      fr: 'La colonne « {other} » correspond déjà à {field} ; cette colonne est ignorée.',
    },
  },
  'required.missing': {
    severity: 'error',
    title: { en: 'Required field empty', nl: 'Verplicht veld leeg', fr: 'Champ obligatoire vide' },
    message: {
      en: '{field} is required.',
      nl: '{field} is verplicht.',
      fr: '{field} est obligatoire.',
    },
  },
  'type.number': {
    severity: 'error',
    title: { en: 'Not a number', nl: 'Geen getal', fr: 'Pas un nombre' },
    message: {
      en: '"{value}" is not a number.',
      nl: '"{value}" is geen getal.',
      fr: '« {value} » n’est pas un nombre.',
    },
  },
  'type.integer': {
    severity: 'error',
    title: { en: 'Not a whole number', nl: 'Geen geheel getal', fr: 'Pas un nombre entier' },
    message: {
      en: '"{value}" must be a whole number.',
      nl: '"{value}" moet een geheel getal zijn.',
      fr: '« {value} » doit être un nombre entier.',
    },
  },
  'type.tooLarge': {
    severity: 'error',
    title: { en: 'Number too large', nl: 'Getal te groot', fr: 'Nombre trop grand' },
    message: {
      en: '{value} has too many digits: at most {max} before the decimal point.',
      nl: '{value} heeft te veel cijfers: maximaal {max} voor de komma.',
      fr: '{value} a trop de chiffres : {max} au maximum avant la virgule.',
    },
  },
  'type.rounded': {
    severity: 'warning',
    title: { en: 'Number will be rounded', nl: 'Getal wordt afgerond', fr: 'Nombre arrondi' },
    message: {
      en: '{value} has more than {max} decimals; Salesforce will round it.',
      nl: '{value} heeft meer dan {max} decimalen; Salesforce rondt het af.',
      fr: '{value} a plus de {max} décimales ; Salesforce l’arrondira.',
    },
  },
  'type.date': {
    severity: 'error',
    title: { en: 'Not a date', nl: 'Geen datum', fr: 'Pas une date' },
    message: {
      en: '"{value}" is not a date. Use dd/mm/yyyy.',
      nl: '"{value}" is geen datum. Gebruik dd/mm/jjjj.',
      fr: '« {value} » n’est pas une date. Utilisez jj/mm/aaaa.',
    },
  },
  'type.dateImpossible': {
    severity: 'error',
    title: { en: 'Impossible date', nl: 'Onmogelijke datum', fr: 'Date impossible' },
    message: {
      en: '{value} does not exist.',
      nl: '{value} bestaat niet.',
      fr: '{value} n’existe pas.',
    },
  },
  'type.datetime': {
    severity: 'error',
    title: { en: 'Not a date and time', nl: 'Geen datum en tijd', fr: 'Pas une date et heure' },
    message: {
      en: '"{value}" is not a date and time. Use dd/mm/yyyy hh:mm.',
      nl: '"{value}" is geen datum en tijd. Gebruik dd/mm/jjjj uu:mm.',
      fr: '« {value} » n’est pas une date et heure. Utilisez jj/mm/aaaa hh:mm.',
    },
  },
  'type.boolean': {
    severity: 'error',
    title: { en: 'Not yes or no', nl: 'Geen ja of nee', fr: 'Ni oui ni non' },
    message: {
      en: '"{value}" is not yes or no. Use yes/no, ja/nee, oui/non, true/false or 1/0.',
      nl: '"{value}" is geen ja of nee. Gebruik ja/nee, yes/no, oui/non, true/false of 1/0.',
      fr: '« {value} » n’est ni oui ni non. Utilisez oui/non, ja/nee, yes/no, true/false ou 1/0.',
    },
  },
  'type.email': {
    severity: 'error',
    title: { en: 'Invalid email', nl: 'Ongeldig e-mailadres', fr: 'E-mail invalide' },
    message: {
      en: '"{value}" is not a valid email address.',
      nl: '"{value}" is geen geldig e-mailadres.',
      fr: '« {value} » n’est pas une adresse e-mail valide.',
    },
  },
  'type.url': {
    severity: 'warning',
    title: { en: 'Suspicious URL', nl: 'Verdachte URL', fr: 'URL suspecte' },
    message: {
      en: '"{value}" does not look like a web address.',
      nl: '"{value}" lijkt geen webadres.',
      fr: '« {value} » ne ressemble pas à une adresse web.',
    },
  },
  'type.tooLong': {
    severity: 'error',
    title: { en: 'Text too long', nl: 'Tekst te lang', fr: 'Texte trop long' },
    message: {
      en: 'Text is {length} characters; {field} allows at most {max}.',
      nl: 'Tekst is {length} tekens lang; {field} laat er maximaal {max} toe.',
      fr: 'Le texte fait {length} caractères ; {field} en accepte {max} au maximum.',
    },
  },
  'picklist.invalid': {
    severity: 'error',
    title: { en: 'Value not in picklist', nl: 'Waarde niet in keuzelijst', fr: 'Valeur hors liste' },
    message: {
      en: '"{value}" is not an allowed value for {field}.{hint}',
      nl: '"{value}" is geen toegelaten waarde voor {field}.{hint}',
      fr: '« {value} » n’est pas une valeur autorisée pour {field}.{hint}',
    },
  },
  'picklist.unrestricted': {
    severity: 'warning',
    title: { en: 'New picklist value', nl: 'Nieuwe keuzelijstwaarde', fr: 'Nouvelle valeur de liste' },
    message: {
      en: '"{value}" is not in the {field} picklist. Salesforce will accept it, but it will not appear in the list.',
      nl: '"{value}" staat niet in de keuzelijst {field}. Salesforce aanvaardt het, maar het verschijnt niet in de lijst.',
      fr: '« {value} » ne figure pas dans la liste {field}. Salesforce l’acceptera, mais la valeur n’apparaîtra pas dans la liste.',
    },
  },
  'picklist.recordType': {
    severity: 'error',
    title: {
      en: 'Value not allowed for record type',
      nl: 'Waarde niet toegelaten voor recordtype',
      fr: 'Valeur non autorisée pour ce type',
    },
    message: {
      en: '"{value}" is not allowed for record type {recordType}. Allowed: {allowed}.',
      nl: '"{value}" is niet toegelaten voor recordtype {recordType}. Toegelaten: {allowed}.',
      fr: '« {value} » n’est pas autorisé pour le type d’enregistrement {recordType}. Autorisé : {allowed}.',
    },
  },
  'picklist.dependent': {
    severity: 'error',
    title: { en: 'Invalid combination', nl: 'Ongeldige combinatie', fr: 'Combinaison invalide' },
    message: {
      en: '"{value}" is not allowed when {controller} is "{controllerValue}". Allowed: {allowed}.',
      nl: '"{value}" is niet toegelaten als {controller} "{controllerValue}" is. Toegelaten: {allowed}.',
      fr: '« {value} » n’est pas autorisé quand {controller} vaut « {controllerValue} ». Autorisé : {allowed}.',
    },
  },
  'recordType.unknown': {
    severity: 'error',
    title: { en: 'Unknown record type', nl: 'Onbekend recordtype', fr: 'Type d’enregistrement inconnu' },
    message: {
      en: '"{value}" is not a record type of {object}. Available: {allowed}.',
      nl: '"{value}" is geen recordtype van {object}. Beschikbaar: {allowed}.',
      fr: '« {value} » n’est pas un type d’enregistrement de {object}. Disponibles : {allowed}.',
    },
  },
  'recordType.unavailable': {
    severity: 'error',
    title: {
      en: 'Record type not available',
      nl: 'Recordtype niet beschikbaar',
      fr: 'Type d’enregistrement indisponible',
    },
    message: {
      en: 'Record type "{value}" is inactive or not available to your user.',
      nl: 'Recordtype "{value}" is inactief of niet beschikbaar voor jouw gebruiker.',
      fr: 'Le type d’enregistrement « {value} » est inactif ou indisponible pour votre utilisateur.',
    },
  },
  'lookup.notFound': {
    severity: 'error',
    title: { en: 'Related record not found', nl: 'Gekoppeld record niet gevonden', fr: 'Enregistrement lié introuvable' },
    message: {
      en: 'No {object} found with {by} "{value}".',
      nl: 'Geen {object} gevonden met {by} "{value}".',
      fr: 'Aucun {object} trouvé avec {by} « {value} ».',
    },
  },
  'lookup.ambiguous': {
    severity: 'error',
    title: { en: 'Ambiguous name', nl: 'Naam niet uniek', fr: 'Nom ambigu' },
    message: {
      en: '{count} {object} records are called "{value}". Use the ID instead:\n{candidates}',
      nl: '{count} records van {object} heten "{value}". Gebruik de ID:\n{candidates}',
      fr: '{count} enregistrements {object} s’appellent « {value} ». Utilisez l’ID :\n{candidates}',
    },
  },
  'lookup.badId': {
    severity: 'error',
    title: { en: 'Invalid Salesforce ID', nl: 'Ongeldige Salesforce-ID', fr: 'ID Salesforce invalide' },
    message: {
      en: '"{value}" is not a valid Salesforce ID (wrong checksum).',
      nl: '"{value}" is geen geldige Salesforce-ID (controlecijfers kloppen niet).',
      fr: '« {value} » n’est pas un ID Salesforce valide (somme de contrôle incorrecte).',
    },
  },
  'lookup.wrongObject': {
    severity: 'error',
    title: { en: 'ID of the wrong object', nl: 'ID van verkeerd object', fr: 'ID du mauvais objet' },
    message: {
      en: '"{value}" is not the ID of a {object}.',
      nl: '"{value}" is geen ID van een {object}.',
      fr: '« {value} » n’est pas l’ID d’un {object}.',
    },
  },
  'owner.inactive': {
    severity: 'error',
    title: { en: 'Inactive owner', nl: 'Inactieve eigenaar', fr: 'Propriétaire inactif' },
    message: {
      en: 'User {value} is inactive and cannot own records.',
      nl: 'Gebruiker {value} is inactief en kan geen eigenaar zijn.',
      fr: 'L’utilisateur {value} est inactif et ne peut pas être propriétaire.',
    },
  },
  'duplicate.file': {
    severity: 'warning',
    title: { en: 'Duplicate in file', nl: 'Dubbel in bestand', fr: 'Doublon dans le fichier' },
    message: {
      en: 'Same {field} as row {row}.',
      nl: 'Zelfde {field} als rij {row}.',
      fr: 'Même {field} que la ligne {row}.',
    },
  },
  'duplicate.key': {
    severity: 'error',
    title: { en: 'Duplicate key in file', nl: 'Dubbele sleutel in bestand', fr: 'Clé en double' },
    message: {
      en: 'Same {field} as row {row}; each record can appear only once.',
      nl: 'Zelfde {field} als rij {row}; elk record mag maar één keer voorkomen.',
      fr: 'Même {field} que la ligne {row} ; chaque enregistrement ne peut figurer qu’une fois.',
    },
  },
  'duplicate.unique': {
    severity: 'error',
    title: { en: 'Unique ID already in use', nl: 'Unieke ID al in gebruik', fr: 'Identifiant unique déjà utilisé' },
    message: {
      en: '{field} "{value}" must be unique. Check the existing {object} record before inserting.',
      nl: '{field} "{value}" moet uniek zijn. Controleer het bestaande {object}-record vóór het invoegen.',
      fr: '{field} « {value} » doit être unique. Vérifiez l’enregistrement {object} existant avant l’insertion.',
    },
  },
  'duplicate.org': {
    severity: 'warning',
    title: { en: 'Already exists in org', nl: 'Bestaat al in de org', fr: 'Existe déjà dans l’org' },
    message: {
      en: '{field} "{value}" already matches an existing {object} record. Use upsert instead of insert?',
      nl: 'Er bestaat al een {object} met {field} "{value}". Upsert gebruiken in plaats van insert?',
      fr: 'Un {object} avec {field} « {value} » existe déjà. Utiliser upsert au lieu d’insert ?',
    },
  },
  'update.notFound': {
    severity: 'error',
    title: { en: 'Record to update not found', nl: 'Te wijzigen record niet gevonden', fr: 'Enregistrement introuvable' },
    message: {
      en: 'No {object} with {field} "{value}" exists, so it cannot be updated.',
      nl: 'Er bestaat geen {object} met {field} "{value}", dus het kan niet gewijzigd worden.',
      fr: 'Aucun {object} avec {field} « {value} » n’existe ; impossible de le modifier.',
    },
  },
  'country.invalid': {
    severity: 'error',
    title: { en: 'Unknown country', nl: 'Onbekend land', fr: 'Pays inconnu' },
    message: {
      en: '"{value}" is not a country this org knows.',
      nl: '"{value}" is geen land dat deze org kent.',
      fr: '« {value} » n’est pas un pays connu de cette org.',
    },
  },
  'fix.picklist': {
    severity: 'fixed',
    title: { en: 'Picklist value corrected', nl: 'Keuzelijstwaarde verbeterd', fr: 'Valeur de liste corrigée' },
    message: {
      en: 'Changed "{from}" to "{to}".',
      nl: '"{from}" gewijzigd in "{to}".',
      fr: '« {from} » remplacé par « {to} ».',
    },
  },
  'fix.valueMap': {
    severity: 'fixed',
    title: { en: 'Value mapped', nl: 'Waarde omgezet', fr: 'Valeur convertie' },
    message: {
      en: 'Changed "{from}" to "{to}" (mapping file).',
      nl: '"{from}" gewijzigd in "{to}" (mappingbestand).',
      fr: '« {from} » remplacé par « {to} » (fichier de mapping).',
    },
  },
  'fix.country': {
    severity: 'fixed',
    title: { en: 'Country corrected', nl: 'Land verbeterd', fr: 'Pays corrigé' },
    message: {
      en: 'Changed "{from}" to "{to}".',
      nl: '"{from}" gewijzigd in "{to}".',
      fr: '« {from} » remplacé par « {to} ».',
    },
  },
  'fix.date': {
    severity: 'fixed',
    title: { en: 'Date converted', nl: 'Datum omgezet', fr: 'Date convertie' },
    message: {
      en: 'Read "{from}" as {to} (day/month/year).',
      nl: '"{from}" gelezen als {to} (dag/maand/jaar).',
      fr: '« {from} » lu comme {to} (jour/mois/année).',
    },
  },
  'fix.serialDate': {
    severity: 'fixed',
    title: { en: 'Excel date converted', nl: 'Excel-datum omgezet', fr: 'Date Excel convertie' },
    message: {
      en: 'Read Excel date number {from} as {to}.',
      nl: 'Excel-datumgetal {from} gelezen als {to}.',
      fr: 'Nombre de date Excel {from} lu comme {to}.',
    },
  },
  'fix.decimal': {
    severity: 'fixed',
    title: { en: 'Number converted', nl: 'Getal omgezet', fr: 'Nombre converti' },
    message: {
      en: 'Read "{from}" as {to}.',
      nl: '"{from}" gelezen als {to}.',
      fr: '« {from} » lu comme {to}.',
    },
  },
  'fix.multiselect': {
    severity: 'fixed',
    title: { en: 'Multi-select cleaned', nl: 'Meerkeuzewaarde opgekuist', fr: 'Choix multiple nettoyé' },
    message: {
      en: 'Changed "{from}" to "{to}".',
      nl: '"{from}" gewijzigd in "{to}".',
      fr: '« {from} » remplacé par « {to} ».',
    },
  },
} satisfies Record<string, Check>;

export type CheckId = keyof typeof CHECKS;

/** Fixed hint fragments, appended to some messages. */
export const HINTS = {
  didYouMean: { en: ' Did you mean {suggestion}?', nl: ' Bedoel je {suggestion}?', fr: ' Vouliez-vous dire {suggestion} ?' },
} satisfies Record<string, Text>;

export const severityOf = (check: CheckId): Severity => CHECKS[check].severity;

export function fill(template: string, params: Params = {}): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in params ? String(params[key]) : m));
}

/** The full message for an issue. A `suggestion` param adds a "Did you mean …?" hint. */
export function message(check: CheckId, lang: Lang, params: Params = {}): string {
  const hint = params.suggestion === undefined ? '' : fill(HINTS.didYouMean[lang], params);
  return fill(CHECKS[check].message[lang], { ...params, hint });
}

export function title(check: CheckId, lang: Lang): string {
  return CHECKS[check].title[lang];
}

/** Labels used in the generated Excel file and terminal output. */
export const LABELS = {
  status: { en: 'Status', nl: 'Status', fr: 'Statut' },
  issues: { en: 'Issues', nl: 'Problemen', fr: 'Problèmes' },
  ok: { en: 'OK', nl: 'OK', fr: 'OK' },
  warning: { en: 'Warning', nl: 'Waarschuwing', fr: 'Avertissement' },
  error: { en: 'Error', nl: 'Fout', fr: 'Erreur' },
  fixed: { en: 'Fixed', nl: 'Verbeterd', fr: 'Corrigé' },
  data: { en: 'Data', nl: 'Gegevens', fr: 'Données' },
  summary: { en: 'Summary', nl: 'Samenvatting', fr: 'Résumé' },
  fields: { en: 'Fields', nl: 'Velden', fr: 'Champs' },
  file: { en: 'File', nl: 'Bestand', fr: 'Fichier' },
  object: { en: 'Object', nl: 'Object', fr: 'Objet' },
  operation: { en: 'Operation', nl: 'Bewerking', fr: 'Opération' },
  org: { en: 'Org', nl: 'Org', fr: 'Org' },
  checkedAt: { en: 'Checked on', nl: 'Gecontroleerd op', fr: 'Vérifié le' },
  rows: { en: 'Rows checked', nl: 'Gecontroleerde rijen', fr: 'Lignes vérifiées' },
  rowsOk: { en: 'Rows OK', nl: 'Rijen OK', fr: 'Lignes OK' },
  rowsWarning: { en: 'Rows with warnings', nl: 'Rijen met waarschuwingen', fr: 'Lignes avec avertissements' },
  rowsError: { en: 'Rows with errors', nl: 'Rijen met fouten', fr: 'Lignes avec erreurs' },
  cellsFixed: { en: 'Cells fixed', nl: 'Verbeterde cellen', fr: 'Cellules corrigées' },
  emptyRows: { en: 'Empty rows skipped', nl: 'Lege rijen overgeslagen', fr: 'Lignes vides ignorées' },
  problems: { en: 'Problems', nl: 'Problemen', fr: 'Problèmes' },
  check: { en: 'Check', nl: 'Controle', fr: 'Contrôle' },
  severity: { en: 'Severity', nl: 'Ernst', fr: 'Gravité' },
  count: { en: 'Count', nl: 'Aantal', fr: 'Nombre' },
  column: { en: 'Column', nl: 'Kolom', fr: 'Colonne' },
  field: { en: 'Field', nl: 'Veld', fr: 'Champ' },
  label: { en: 'Label', nl: 'Label', fr: 'Libellé' },
  type: { en: 'Type', nl: 'Type', fr: 'Type' },
  required: { en: 'Required', nl: 'Verplicht', fr: 'Obligatoire' },
  allowed: { en: 'Allowed values', nl: 'Toegelaten waarden', fr: 'Valeurs autorisées' },
  yes: { en: 'yes', nl: 'ja', fr: 'oui' },
  otherFields: {
    en: 'Other fields you can fill (add a column with the field name or label)',
    nl: 'Andere velden die je kan invullen (voeg een kolom toe met de veldnaam of het label)',
    fr: 'Autres champs que vous pouvez remplir (ajoutez une colonne avec le nom ou le libellé du champ)',
  },
  notChecked: {
    en: 'Not checked: validation rules, flows and triggers. They only run when records are saved.',
    nl: 'Niet gecontroleerd: validatieregels, flows en triggers. Die lopen pas bij het opslaan.',
    fr: 'Non vérifié : règles de validation, flows et triggers. Ils ne s’exécutent qu’à l’enregistrement.',
  },
} satisfies Record<string, Text>;

export const label = (key: keyof typeof LABELS, lang: Lang): string => LABELS[key][lang];

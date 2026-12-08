import salesforce from 'eslint-config-salesforce-typescript';

export default [
  ...salesforce,
  { rules: { 'header/header': 'off' } },
  // Tests use Salesforce API names (Segment__c) and run cases one by one.
  { files: ['test/**'], rules: { camelcase: 'off', 'no-await-in-loop': 'off' } },
];

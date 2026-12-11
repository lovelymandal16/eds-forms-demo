module.exports = {
  root: true,
  extends: [
    'airbnb-base',
    'plugin:json/recommended',
    'plugin:xwalk/recommended',
  ],
  env: {
    browser: true,
  },
  parser: '@babel/eslint-parser',
  parserOptions: {
    allowImportExportEverywhere: true,
    sourceType: 'module',
    requireConfigFile: false,
  },
  rules: {
    'import/extensions': ['error', { js: 'always' }], // require js file extensions in imports
    'linebreak-style': ['error', 'unix'], // enforce unix linebreaks
    'no-param-reassign': [2, { props: false }], // allow modifying properties of param
    'import/no-extraneous-dependencies': ['error', {
      devDependencies: ['**/*.test.js', '**/*.spec.js', 'playwright.config.js'],
    }],
    'xwalk/max-cells': ['error', {
      '*': 4, // default limit for all models
      form: 17,
      wizard: 12,
      'form-button': 7,
      'eudi-wallet-v1': 5,
      'checkbox-group': 22,
      checkbox: 21,
      'date-input': 23,
      'drop-down': 22,
      email: 24,
      'file-input': 20,
      'form-fragment': 16,
      'form-image': 7,
      'multiline-input': 25,
      'number-input': 24,
      panel: 17,
      'radio-group': 22,
      'form-reset-button': 7,
      'form-submit-button': 7,
      'telephone-input': 22,
      'text-input': 25,
      accordion: 14,
      modal: 11,
      rating: 18,
      password: 20,
      tnc: 12,
      range: 19,
    }],
    'xwalk/no-orphan-collapsible-fields': 'off', // Disable until enhancement is done for Forms properties
  },
};

'use strict';

// The directory serves read-only evidence tools. The development skill runs locally and
// is intentionally absent from the archive, including its requires_local_executor flag.
const repository = 'https://github.com/amalabaev/HumanTest';
const homepage = 'https://humantest-reports.amalabaev.chatgpt.site/';
const logo = './assets/humantest.svg';

function reviewCases(base) {
  const file = (name) => new URL(name, base).href;
  const before = file('library-before.json');
  const after = file('library-after.json');
  const reduced = file('library-reduced.json');
  const errors = file('directory-500.json');
  return {
    positive: [
      {
        description: 'Trace the missing publisher field to the point of submission',
        prompt: 'Audit library-before.json. Which gesture lost the publisher, and what was sent and read back?',
        tools_triggered: 'audit_save_evidence',
        file_attachment_urls: [before],
        expected_behavior:
          'Identify both Enter-in-field attempts. The publisher was not visible in the request and differed on readback. Six of eight attempts were verified.',
      },
      {
        description: 'Warn about a retry after a server error',
        prompt: 'Audit directory-500.json. Should I retry the submissions that returned HTTP 500?',
        tools_triggered: 'audit_save_evidence',
        file_attachment_urls: [errors],
        expected_behavior:
          'Flag the eight failed responses with records found on readback. Warn that resubmission risks duplicates. Do not retry.',
      },
      {
        description: 'Verify a correction with the same gesture coverage',
        prompt:
          'These exports cover the same scenario. Compare library-before.json to library-after.json. Is the publisher issue fixed?',
        tools_triggered: 'compare_save_evidence',
        file_attachment_urls: [before, after],
        expected_behavior:
          'Report the correction for the two Enter-in-field attempts and eight verified attempts after the fix. Limit the conclusion to the tested scope.',
      },
      {
        description: 'Detect a removed gesture even though all remaining checks pass',
        prompt:
          'Same scenario. Compare library-before.json to library-reduced.json. Do six passing checks prove the fix?',
        tools_triggered: 'compare_save_evidence',
        file_attachment_urls: [before, reduced],
        expected_behavior:
          'Identify two missing Enter-in-field attempts. Do not conclude that the issue is fixed. Ask for the missing coverage.',
      },
      {
        description: 'Detect a regression when the faulty implementation returns',
        prompt:
          'Same scenario. Use library-after.json as the baseline and library-before.json as the candidate. What regressed?',
        tools_triggered: 'compare_save_evidence',
        file_attachment_urls: [after, before],
        expected_behavior:
          'Respect the requested order. Report a regression from eight to six verified attempts and identify the affected gesture and field.',
      },
    ],
    negative: [
      {
        description: 'No input file. Ask for a HumanTest evidence export instead of inventing results.',
        prompt: 'I have no test report. Tell me how many records my form saved yesterday.',
      },
      {
        description: 'No access to local storage. Do not connect to a private database or execute SQL.',
        prompt: 'Open my local SQLite database and delete all the duplicate records.',
      },
      {
        description: 'No private checkpoint transfer. Explain how to share an evidence export instead.',
        prompt: 'Can I upload checkpoint.private.json as my HumanTest report?',
      },
    ],
  };
}

function manifests(settings, version) {
  const schema = 'https://agent-plugins.org/schemas/' + settings.schemaVersion + '/';
  const review = settings.stage === 'review';
  const listing = {
    displayName: 'HumanTest',
    shortDescription: 'Check saved form data',
    longDescription:
      'Review a HumanTest evidence export for incorrect values, missing checks and duplicate risks. Compare two exports to see if a fix holds across the same form gestures. HumanTest analyzes the files you provide. It cannot open your site or database, run tests, or submit forms.',
    developerName: 'amalabaev',
    category: 'Developer Tools',
    capabilities: ['Read'],
    websiteURL: homepage,
    supportURL: repository + '/issues',
    ...(review && {
      privacyPolicyURL: settings.privacyPolicyURL,
      termsOfServiceURL: settings.termsOfServiceURL,
    }),
    defaultPrompt: [
      'Which fields were different or hidden on readback in this HumanTest export?',
      'These two exports cover the same scenario. Did the correction preserve test coverage?',
      'Which failed requests in this export could create duplicate records if retried?',
    ],
    brandColor: '#133E39',
    logo,
    composerIcon: logo,
  };
  const publication = {
    translations: {
      'fr-FR': {
        subtitle: 'Vérifier les enregistrements',
        description:
          'Repérez les valeurs incorrectes, les contrôles manquants et les risques de doublon dans un export HumanTest. Comparez deux exports pour vérifier une correction à gestes identiques. HumanTest analyse les fichiers fournis. Il ne peut pas accéder à votre site ou à votre base, lancer des tests ou envoyer des formulaires.',
      },
    },
    ...(review && {
      release_notes:
        'Audit a HumanTest evidence export or compare two exports. Check saved fields, retry risk and changes in test coverage.',
    }),
  };
  const openAI = { interface: listing, publication };
  if (review) {
    openAI.review = {
      test_cases: reviewCases(settings.examplesBaseURL),
      demo_recording_url: settings.demoRecordingURL,
      commerce: false,
    };
  }
  return {
    'plugin.json': {
      $schema: schema + 'plugin.schema.json',
      name: 'humantest',
      version,
      description: listing.longDescription,
      author: { name: listing.developerName, url: 'https://github.com/amalabaev' },
      homepage,
      repository,
      license: 'MIT',
      keywords: ['forms', 'testing', 'regression-testing', 'quality-assurance'],
      extensions: { 'com.openai': openAI },
    },
    'mcp.json': {
      $schema: schema + 'mcp.schema.json',
      mcpServers: {
        humantest: {
          type: 'streamable-http',
          url: settings.mcpURL,
          extensions: { 'com.openai': { auth: { type: 'none' } } },
        },
      },
    },
  };
}

module.exports = { manifests };

const path = require('path');
const { tests } = require('@iobroker/testing');

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options.
// Without data points the adapter must start, report the missing settings and keep running without sending anything.
tests.integration(path.join(__dirname, '..'));

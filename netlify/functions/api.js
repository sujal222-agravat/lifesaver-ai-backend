const serverless = require('serverless-http');
const { requestHandler } = require('../../server');

// Wrap the raw Node.js handler for AWS Lambda / Netlify Functions
module.exports.handler = serverless(requestHandler);

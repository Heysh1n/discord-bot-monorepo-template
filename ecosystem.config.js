const path = require('path');

module.exports = {
apps: [
    {
      name: "_Template",
      script: "npx",
      args: "tsx script.ts start _Template",
      cwd: "Syndicate-Bots/_Template",
      env: {
        NODE_ENV: "production"
      }
    }
  ]
};
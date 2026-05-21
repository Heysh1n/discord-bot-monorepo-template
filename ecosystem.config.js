module.exports = {
  apps: [
    {
      name: "_Template",
      script: "npx",
      args: "tsx run-bots.ts start _Template",
      cwd: __dirname,
      env: {
        NODE_ENV: "production"
      }
    }
  ]
};

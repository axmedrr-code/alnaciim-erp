// The automated tests can run in their OWN schema of the test database (TEST_DATABASE_SCHEMA, for example "e2e"), so they never touch the working data
// that lives in the default schema ("public") of the same database. The schema is added to the connection as the search_path, which is also what the API
// server started by the tests uses. Without TEST_DATABASE_SCHEMA nothing changes. Create the schema once with: node src/scripts/create-test-schema.js
function withSchema(url) {
  const schema = process.env.TEST_DATABASE_SCHEMA;
  if (!schema) return url;
  if (!/^[a-z_][a-z0-9_]*$/.test(schema) || schema === 'public') throw new Error('TEST_DATABASE_SCHEMA must be a plain name, not "public"');
  return url + (url.includes('?') ? '&' : '?') + 'options=' + encodeURIComponent('-c search_path=' + schema);
}
module.exports = { withSchema };

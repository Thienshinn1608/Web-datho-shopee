// Transitional assertion interface for existing HTTP regression scenarios.
// Every statement executes on the fixture's real PostgreSQL connection; this
// helper neither intercepts application APIs nor fabricates query results.
export async function withQaPostgres(sandbox, callback) {
  if (!/^thienstore_qa_[a-f0-9]{32}$/.test(sandbox.database?.schema || '')) throw new Error('Owned PostgreSQL QA schema required.');
  return sandbox.database.withClient(async client => {
    async function rows(sql, values) {
      const result = await client.query(sql, values);
      return result.rows.map(row => Object.fromEntries(Object.entries(row).map(([key, raw]) => {
        const field = result.fields.find(field => field.name === key);
        let value = raw;
        if (value instanceof Date) value = value.toISOString();
        if (value !== null && [20, 1700].includes(field?.dataTypeID)) {
          value = Number(value);
          if (!Number.isSafeInteger(value)) throw new Error('Unsafe numeric QA assertion value.');
        }
        return [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), value];
      })));
    }
    const database = {
      prepare(sql) {
        return {
          async get(...values) { return (await rows(sql, values))[0]; },
          async all(...values) { return rows(sql, values); },
          async run(...values) { return client.query(sql, values); },
        };
      },
      async exec(sql) { await client.query(sql); },
    };
    return callback(database);
  });
}

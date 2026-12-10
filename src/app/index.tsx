// App Worker entry. Routes, views and the scheduled handler are added by later issues.
export default {
  async fetch(): Promise<Response> {
    return new Response(null, { status: 404 });
  },
  async scheduled(): Promise<void> {},
};

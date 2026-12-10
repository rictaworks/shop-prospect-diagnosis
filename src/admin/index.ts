// Admin Worker entry. Routes are added by later issues.
export default {
  async fetch(): Promise<Response> {
    return new Response(null, { status: 404 });
  },
};

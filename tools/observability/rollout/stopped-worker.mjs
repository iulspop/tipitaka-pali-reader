// An independent intake stop must work even when every storage binding is gone.
export default {
  fetch() {
    return new Response(null, {
      status: 410,
      headers: { "Cache-Control": "no-store" },
    });
  },
  scheduled() {},
};

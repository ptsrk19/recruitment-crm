const test = require("node:test");
const assert = require("node:assert/strict");
const { wrapAsyncRouteHandlers } = require("../src/lib/asyncRouteErrors");

function appWithHandler(handler) {
  const routeLayer = { handle: handler };
  return {
    app: {
      _router: {
        stack: [{
          handle: {
            stack: [{ route: { stack: [routeLayer] } }]
          }
        }]
      }
    },
    routeLayer
  };
}

test("forwards rejected async route handlers to Express next()", async () => {
  const expected = new Error("database unavailable");
  const { app, routeLayer } = appWithHandler(async () => {
    throw expected;
  });

  wrapAsyncRouteHandlers(app);

  let received;
  await new Promise((resolve) => {
    routeLayer.handle({}, {}, (error) => {
      received = error;
      resolve();
    });
  });

  assert.equal(received, expected);
});

test("does not alter synchronous route handlers", () => {
  const handler = (_req, res) => res.end("ok");
  const { app, routeLayer } = appWithHandler(handler);

  wrapAsyncRouteHandlers(app);

  assert.equal(routeLayer.handle, handler);
});

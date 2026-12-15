// Express 4 ignores rejected promises returned by async route handlers.
// Traverse mounted routers once at startup and forward those rejections to next().
function wrapAsyncRouteHandlers(app) {
  const appLayers = app && app._router && Array.isArray(app._router.stack) ? app._router.stack : [];

  for (const appLayer of appLayers) {
    const router = appLayer.handle;
    if (!router || !Array.isArray(router.stack)) continue;

    for (const routerLayer of router.stack) {
      if (!routerLayer.route || !Array.isArray(routerLayer.route.stack)) continue;

      for (const routeLayer of routerLayer.route.stack) {
        const handler = routeLayer.handle;
        if (!handler || handler.constructor?.name !== "AsyncFunction") continue;

        routeLayer.handle = function asyncErrorForwarder(req, res, next) {
          return Promise.resolve(handler.call(this, req, res, next)).catch(next);
        };
      }
    }
  }
}

module.exports = { wrapAsyncRouteHandlers };

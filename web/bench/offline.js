// Reader startup can use the local place without waiting for a server.
export const convexClient = {
	connectionState: () => ({ isWebSocketConnected: false }),
};

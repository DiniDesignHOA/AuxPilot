/** Variant G: watch the connections of the old page, without changing how it connects */
{
	const run = new URLSearchParams(location.search).get("run");
	const events = [];
	const add = (name) =>
	{
		events.push([name, performance.now()]);
		window.classicTest.onEvent?.();
	};
	window.classicTest = { events, onEvent: null };
	window.WebSocket = class extends WebSocket
	{
		constructor(url)
		{
			super(`${url}/?run=${run}`); //the server refuses everything it sends
			add("attempt");
			this.addEventListener("open", () => add("connected"));
			this.addEventListener("message", (event) => JSON.parse(event.data).config && add("config"));
		}
	};
}

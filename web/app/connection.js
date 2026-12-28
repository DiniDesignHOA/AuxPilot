import { nudge, stopNudge } from "./alive.js";

/*
 * NEVER CLOSE A CONNECTION THAT IS STILL BEING ESTABLISHED, not even when the page is left.
 *
 * Safari on the iPhone often holds a new WebSocket back until the page requests something else from
 * the server. Giving up after a second and trying again made it much worse: 5 of 10 attempts had no
 * data after 15 seconds (iPhone, iOS 26.3.1, 23.12.2026), and Safari may not recover from it at all
 * (https://bugs.webkit.org/show_bug.cgi?id=228296). A small web request released every one of the
 * 19 connections that were stuck, after about 20 ms.
 *
 * test/connection.page.test.js fails if somebody brings it back.
 */

/** an attempt that takes longer gets help from a web request, again and again until there is a connection.
    Only one request is open at a time, see alive.js */
const NUDGE_AFTER = 300;
const NUDGE_INTERVAL = 1000;

/** then there is a second attempt next to the first one, like in the original */
const SECOND_AFTER = 2000;
const MAX_ATTEMPTS = 2;

/** the server answers web requests for this long, but there still is no connection: it may never come */
const STUCK_AFTER = 5000;

/** how long an established connection may take for the start data */
const START_DATA_TIMEOUT = 2000;

/** pause before the next attempt, after one failure, after two, ... */
const PAUSES = [0, 250, 500, 1000, 2000];

/** ask for a sign after this silence, and how long to wait for it */
const CHECK_AFTER = 2000;
const CHECK_TIMEOUT = 3000;

/** the same when there is a reason for doubt, for example after unlocking the phone */
const DOUBT_TIMEOUT = 1000;

const TICK = 250;

/**
 * Keep a connection to the server and open it again whenever it gets lost.
 * The first attempt that succeeds is used. The server sends nothing to the other one and takes
 * nothing from it, and it is closed as soon as it is established.
 * @param {string} url - with a query
 * @param {object} callbacks
 * @param {(message: object) => void} callbacks.onMessage - the first message after connecting is always the configuration
 * @param {() => void} callbacks.onLost - there is no connection, nothing is known any more
 * @param {() => void} [callbacks.onDoubt] - nothing may be changed until onConfirmed or onLost
 * @param {() => void} [callbacks.onConfirmed] - the connection still works, all values are up to date
 * @param {() => void} [callbacks.onStuck] - no attempt gets anywhere although the server answers. Called repeatedly
 * @param {(name: string) => void} [callbacks.onStep] - to measure times
 * @param {Array<string>} [callbacks.protocols] - the token of the admin area
 */
export function connect(url, { onMessage, onLost, onDoubt = () => {}, onConfirmed = () => {}, onStuck = () => {}, onStep = () => {}, protocols = [] })
{
	const { origin } = new URL(url.replace(/^ws/, "http"));

	/** attempts that are not established yet, with the time they were started */
	const attempts = new Map();
	/** the connection in use */
	let socket = null;
	let isReady = false; //the start data has arrived
	let isAway = false;
	let failures = 0;
	let startDataTimer = null, retryTimer = null, nudgeTimer = null, secondTimer = null;

	/** since when every web request has been answered while attempts are stuck */
	let answeredSince = null;

	let lastSign = 0;
	let checkNumber = 0;
	/** the question that has not been answered yet */
	let check = null;

	function open()
	{
		clearTimeout(retryTimer);
		retryTimer = null;
		if(isAway || socket)
		{
			return;
		}
		if(!nudgeTimer)
		{
			help(NUDGE_AFTER);
		}
		if(attempts.size >= MAX_ATTEMPTS)
		{
			return;
		}
		onStep("attempt");
		const attempt = new WebSocket(`${url}&claim=1`, protocols);
		attempts.set(attempt, Date.now());
		attempt.onopen = () =>
		{
			attempts.delete(attempt);
			if(isAway || socket)
			{
				attempt.onclose = null;
				attempt.close(); //not needed any more. Only now it may be closed, see above
				return;
			}
			use(attempt);
		};
		attempt.onclose = () =>
		{
			attempts.delete(attempt);
			if(attempts.size === 0)
			{
				stopHelping();
			}
			if(!isAway && !socket)
			{
				fail();
			}
		};
	}

	/** get attempts going that are stuck */
	function help(delay)
	{
		stopHelping();
		nudgeTimer = setTimeout(sendNudge, delay);
		secondTimer = setTimeout(open, SECOND_AFTER);
	}

	function sendNudge()
	{
		onStep("nudge");
		const timer = nudgeTimer = setTimeout(sendNudge, NUDGE_INTERVAL);
		nudge(origin)?.then((isAnswered) => onNudged(isAnswered, timer));
	}

	function onNudged(isAnswered, timer)
	{
		if(!isAnswered)
		{
			answeredSince = null;
		}
		else if(nudgeTimer === timer) //otherwise the answer is late or helping has ended
		{
			answeredSince ??= Date.now();
			if(Date.now() - answeredSince >= STUCK_AFTER)
			{
				onStuck();
			}
		}
	}

	function stopHelping()
	{
		answeredSince = null;
		clearTimeout(nudgeTimer);
		clearTimeout(secondTimer);
		nudgeTimer = secondTimer = null;
	}

	function use(established)
	{
		onStep("connected");
		stopHelping();
		clearTimeout(retryTimer);
		retryTimer = null;
		socket = established;
		socket.onclose = fail;
		socket.onmessage = (event) => receive(JSON.parse(event.data));
		startDataTimer = setTimeout(fail, START_DATA_TIMEOUT);
		transmit({ claim: true });
	}

	/** the time lets the server refuse changes that were stuck on their way */
	const transmit = (message) => socket.send(JSON.stringify({ ...message, at: Date.now() }));

	function receive(message)
	{
		lastSign = Date.now();
		if(!isReady)
		{
			isReady = true;
			failures = 0;
			clearTimeout(startDataTimer);
		}
		//older messages may still have been on their way, only the answer to the question counts.
		//Everything sent before it has arrived, too
		if(message.checked !== undefined && message.checked === check?.number)
		{
			const { isDoubt } = check;
			check = null;
			if(isDoubt)
			{
				onStep("confirmed");
				onConfirmed();
			}
			return;
		}
		onMessage(message);
	}

	/** end the connection in use. Attempts are left alone */
	function drop()
	{
		clearTimeout(startDataTimer);
		const old = socket;
		socket = check = null;
		isReady = false;
		if(old)
		{
			old.onclose = old.onmessage = null;
			old.close();
		}
	}

	/** the connection is lost, or an attempt didn't work */
	function fail()
	{
		onStep(isReady ? "lost" : "failed");
		//losing a working connection is no failed attempt, so there is no pause
		const pause = isReady ? 0 : PAUSES[Math.min(failures++, PAUSES.length - 1)];
		drop();
		retryTimer ??= setTimeout(open, pause);
		onLost();
	}

	function ask(isDoubt)
	{
		check = { number: ++checkNumber, isDoubt, until: Date.now() + (isDoubt ? DOUBT_TIMEOUT : CHECK_TIMEOUT) };
		transmit({ check: check.number });
	}

	//a lost WiFi doesn't close the connection, it just gets silent
	const watchdog = setInterval(() =>
	{
		if(check && Date.now() > check.until)
		{
			fail();
		}
		else if(isReady && !check && Date.now() - lastSign > CHECK_AFTER)
		{
			ask(false);
		}
	}, TICK);

	open();

	function leave()
	{
		if(!isAway)
		{
			isAway = true;
			clearTimeout(retryTimer);
			retryTimer = null;
			stopHelping();
			stopNudge(origin);
			drop();
			onLost();
		}
	}

	return {
		send(message)
		{
			if(isReady && socket.readyState === WebSocket.OPEN)
			{
				transmit(message);
			}
		},

		/** The page is back or the network has changed: find out at once whether the connection still works */
		check()
		{
			isAway = false;
			if(!socket)
			{
				failures = 0;
				if(attempts.size > 0)
				{
					stopNudge(origin); //one from before may be stuck
					help(0);
				}
				if([...attempts.values()].every((startedAt) => Date.now() - startedAt >= SECOND_AFTER))
				{
					open();
				}
			}
			else if(isReady && !check?.isDoubt)
			{
				onStep("check");
				onDoubt();
				ask(true);
			}
		},

		/** The page is being left or loaded again. check() connects again if it comes back */
		leave,

		close()
		{
			clearInterval(watchdog);
			leave();
		}
	};
}

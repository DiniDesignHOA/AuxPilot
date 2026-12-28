# Plan: a fallback over normal web requests

As of 2026-12-23. **Only a reserve, none of this is built.** We decided to leave the fallback out: in the test on
the iPhone, one small, empty web request released each of the 19 stuck live connections after about 20 ms. The plan
stays here in case that isn't enough one day. It is only built after an explicit decision.

## What it is about

In Safari on the iPhone the live connection (WebSocket) sometimes hangs for a long time while normal web requests
work. The fallback bridges that time: the mix can be used until the live connection is there.

It is only needed when no simpler variant of the test page stays reliably below 2 s.

## What the app does

1. The app opens the live connection first, as before.
2. If it isn't there after 1 s, the app also signs in over the fallback and gets the start data. The mix can be used then.
3. It keeps fetching new values: the server answers a request only when there is something new, after 10 s at the
   latest. There is never more than one such request.
4. In the background the app keeps trying the live connection.
5. Once it is there, the app switches back, but only while no fader and no tile on the stage is being moved.
   Otherwise it waits until the finger lets go and the last value is confirmed.

If the fallback doesn't answer for 3 s either, the app shows "No connection" as it does today and locks everything.

## The same rights through the same code

Today `handleBrowserMessage(socket, data)` in `index.js` checks every message: address, mix, channel, range, level
limit, unknown values. That function stays the only place for it.

- Instead of the WebSocket it gets a **client**: an object with the open mix, device, page, admin flag and `send()`.
- There are two kinds of clients. One sends over the WebSocket, the other puts messages into a queue that the next
  web request empties.
- Rights, passing on new values, "in use" and cleaning up only work with clients and don't know the way they came.
- The fallback never gives admin rights.

This is built in two separate steps: first only the change to clients, with which nothing may behave differently and
all existing tests pass. Only then the second way is added.

## Interface

| Request | Purpose |
|---|---|
| `POST /live/open` | Sign in. Answer: the start data and a random key for exactly this page |
| `POST /live/receive` | Fetch new values, with the number of the last message received |
| `POST /live/send` | Send messages, the same as over the live connection |
| `POST /live/close` | Sign out, also when leaving the page |

All of them are POST requests, reading too. The key is in a header, never in the address, so it ends up in no log.

## Protection from other websites

A foreign website that is open on a device in the same WiFi must not read or change anything.

- **Origin:** `Origin` has to be there and match the address of the server exactly. Today the server accepts requests
  without `Origin`, because programs send none. The fallback has no such exception.
- **Own address:** `Host` has to be an IP address of this computer, its name or `localhost`. That keeps a foreign
  website from passing itself off as ours with a redirected name.
- **Key:** 128 bits of randomness, only in the memory of page and server. It ends with signing out, after 15 s without
  a request and with a new session.
- **No access from outside:** the server allows no requests from other pages (no CORS) and requires
  `Content-Type: application/json`.
- **Limits:** at most 4096 bytes per message as today, at most 40 messages per request and a fixed limit for the
  number of clients at the same time.

This doesn't protect from somebody in the WiFi who writes a program. That person has exactly the rights of a musician,
as today, and nothing more.

## Protection from late commands

- **Running number:** every command of a page gets a number, shared by both ways. The server remembers the highest one
  per page and drops everything that isn't higher.
- **One after the other:** only one sending request is on its way at a time. What changes meanwhile is collected, only
  the latest value per fader. The final value is always sent.
- **Age:** without an answer for 2 s the way counts as broken. The app sends nothing later, it asks for the values
  again. The server drops commands of a client that has signed out.
- **Switching:** page and server agree on a new number for the way. From then on the server only accepts commands over
  the new way. The old one is invalid at once.
- **After switching** the usual rule applies: read first, then show. The app sends nothing by itself.
- **Finger on the fader:** incoming values still don't overwrite it. After letting go the app asks the console for the value.

## What stays the same

- The live connection stays the normal way. Without a problem the fallback is never used.
- Nothing new goes to the console: the same OSC addresses, the same place in the code.
- `/classic` and `/admin` don't get the fallback.
- Installation, port and Docker stay the same.

## Tests

For every rule a test that tries to get around it:

- All existing tests of the rights run over **both** ways with the same result.
- A foreign or missing origin, a wrong `Host`, a wrong, expired or foreign key, messages that are too big or too many.
- An old command arrives after a newer one: the fader doesn't jump back.
- Switching in both directions while a fader is moved: no gap, no jump, no change sent twice.
- The answer to a command gets lost: nothing is repeated blindly.
- A new session and an outage of the console during the fallback.
- Loading again, unlocking and switching send nothing to the console.
- Two devices in the same mix, one per way: both show the same values.
- Load: 12 devices on the fallback at the same time with 48 channels.

## Order

1. The change to clients without a new function, its own commit.
2. Reading over the fallback, then a test on the iPhone.
3. Commands over the fallback with numbers and all protections.
4. Switching back and forth, then a test on the iPhone with locking the screen and losing the WiFi.

Every step needs approval before the next one starts.

## Risks

- **More code that matters for security.** Therefore only one place for the rights, and the plain change first.
- **Slightly more delay.** Part 1 of the test page measures how much.
- **More requests in the WiFi** while many devices use the fallback.
- **Maybe not needed.** If the small web request or the second port solves the problem, that is the simpler solution.

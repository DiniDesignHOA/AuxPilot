# OSC protocol, as observed

Only what a console or its offline software has really sent. No names or addresses of a show in here.

## SD12 offline software, version not confirmed yet (2026-12-27)

Device "DiGiCo Pad" under Setup > External Control. AuxPilot has been checked with an SD12 and an SD10 since,
but the details below were only recorded with the offline software.

* It receives on the port "Receive" on all addresses of the computer and answers from another, random port.
* `/Console/Channels/?` is answered with one message each: `/Console/Input_Channels`, `Aux_Outputs`, `Group_Outputs`,
  `Talkback_Outputs`, `Control_Groups`, `Matrix_Inputs`, `Matrix_Outputs`, `Graphic_EQ`, `Multis` (whole numbers) and
  `/Console/Aux_Outputs/modes` (1 = mono, 2 = stereo).
* `/Snapshots/Current_Snapshot/?` is answered with -1 until a snapshot has been recalled or made.
* A recall sends `/Snapshots/Recall_Snapshot/{n}`, `Change_Surface_Snapshot/{n}`, `Current_Snapshot`, then only the values
  that change, then `End_Recall_Snapshot`. All within about 50 ms. In 7 recalls it never sent `/Console/Session/!`.
* `/Snapshots/names/?` is answered with one `/Snapshots/name` per snapshot: index, number, 0, name.
* Another session: first `/Console/Session/Filename`, then `/Console/Session/!` (13 s later in this case), then about
  1700 messages with the state of all channels and outputs, without having been asked.
* `send_level`: -150 to 10 dB, read back exactly as sent, as 32 bit number.
* `send_pan`: 0 to 1. It also answers and can be set when the aux is mono.
* It reports every change back, about 30 ms later, also to who has made it.
* 560 questions at 40 per second: all answered, median 20 ms, at most 61 ms. 140 at once: all answered within 29 ms.

Seen, but not used by AuxPilot:

* `/Aux_Outputs/{aux}/EQ/eq_curve_2` and `eq_curve_3`, `fader`, `mute`, `solo` and some of `Dynamics`. The bands of
  the EQ (`eq_gain_2`, `eq_freq_2`, `eq_Q_2` …) were only seen at input channels.
* No address for level meters was seen.

A change of `send_pan` is reported back with a tiny difference: 0.10000000149 comes back as 0.09999999404.

Used since 28.12.2026, seen and asked with the same software:

* `/Input_Channels/{ch}/Channel_Input/stereo_mode`: 2 = stereo, 1 = mono. Sent when a session is loaded, and every
  question (`/?`) was answered, 70 of 70. The stereo inputs were the ones the channel list of the software shows.
* `/Input_Channels/{ch}/Aux_Send/{aux}/send_on`: 1 = on, 0 = off. 280 of 280 questions were answered. Raising a level
  by OSC doesn't turn a send on. Setting it to 1 does: the software reports 1 within 3 s and still answers 1 more than 10 s later,
  also after the level went up and down again. Level and pan stayed as they were, and nothing else was reported.
  AuxPilot sends 1 when somebody raises the level of a send that is off, never 0.

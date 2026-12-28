const SEND_INTERVAL = 34; //about 30 messages per second and value
const ASK_AGAIN_AFTER = 3000;

/**
 * The values of the open mix, shared by all views. The desk is the truth: a value is unknown
 * until the desk has told it, and unknown values can't be changed.
 * @param {object} callbacks
 * @param {(message: object) => void} callbacks.send - send a message to the server
 * @param {(channel: number) => void} callbacks.onChange - a value of a channel has changed
 * @param {() => void} [callbacks.onComplete] - all values of the mix have arrived
 */
export function createModel({ send, onChange, onComplete = () => {} })
{
	let mix = null;
	let channels = [];
	let askTimer = null;
	let isComplete = false;
	const values = { level: new Map(), pan: new Map() };
	/** channels the desk has turned off in this mix. Only the desk tells when one is on again */
	const off = new Set();

	/** channels that are being moved on this device, with what has been sent for each value */
	const held = new Map();
	/** the server has to know when a new movement starts */
	let touches = 0;

	const address = (channel, parameter) => `/Input_Channels/${channel}/Aux_Send/${mix.channel}/send_${parameter}`;
	const parameters = () => mix.stereo ? ["level", "pan"] : ["level"]; //there is no panorama in mono
	const ask = (channel, parameter) => send({ address: address(channel, parameter) + "/?" });

	function checkComplete()
	{
		if(!isComplete && parameters().every((parameter) => channels.every((channel) => values[parameter].has(channel))))
		{
			isComplete = true;
			onComplete();
		}
	}

	function askMissing()
	{
		//channel by channel, so the first ones are complete early
		for(const channel of channels)
		{
			parameters().filter((parameter) => !values[parameter].has(channel)).forEach((parameter) => ask(channel, parameter));
		}
	}

	function transmit(channel, parameter, hold)
	{
		clearTimeout(hold.timer);
		hold.timer = null;
		const value = values[parameter].get(channel);
		if(hold.sent !== value)
		{
			hold.sent = value;
			hold.sentAt = Date.now();
			send({ address: address(channel, parameter), args: [value], touch: hold.touch });
		}
	}

	function set(channel, parameter, value)
	{
		const hold = held.get(channel)[parameter];
		if(values[parameter].get(channel) === value)
		{
			return;
		}
		values[parameter].set(channel, value);
		onChange(channel);
		hold.timer ??= setTimeout(transmit, Math.max(0, hold.sentAt + SEND_INTERVAL - Date.now()), channel, parameter, hold);
	}

	/** stop changing a value without sending anything */
	function drop(channel, parameter)
	{
		clearTimeout(held.get(channel)?.[parameter]?.timer);
		delete held.get(channel)?.[parameter];
		values[parameter].delete(channel);
	}

	const model = {
		/**
		 * @param {{channel: number, stereo: boolean, maxLevel: number}} newMix
		 * @param {Array<number>} newChannels
		 */
		open(newMix, newChannels)
		{
			model.close();
			mix = newMix;
			channels = newChannels;
			isComplete = false;
			askMissing();
			checkComplete();
			askTimer = setInterval(askMissing, ASK_AGAIN_AFTER);
		},

		/**
		 * The admin has changed the settings of the open mix. What isn't allowed any more ends at once,
		 * everything else goes on.
		 */
		change(newMix, newChannels)
		{
			const removed = channels.filter((channel) => !newChannels.includes(channel));
			mix = newMix;
			for(const channel of removed)
			{
				drop(channel, "level");
				drop(channel, "pan");
				held.delete(channel);
				off.delete(channel);
			}
			if(!mix.stereo)
			{
				channels.forEach((channel) => drop(channel, "pan"));
			}
			channels.forEach(onChange);
			channels = newChannels;
			askMissing();
		},

		/** forget everything and send nothing any more */
		close()
		{
			clearInterval(askTimer);
			held.forEach((hold) => Object.values(hold).forEach(({ timer }) => clearTimeout(timer)));
			held.clear();
			values.level.clear();
			values.pan.clear();
			off.clear();
			mix = null;
			channels = [];
		},

		isStereo: () => mix?.stereo === true,
		isAnyHeld: () => held.size > 0,
		isHeld: (channel) => held.has(channel),
		level: (channel) => values.level.get(channel),
		pan: (channel) => values.pan.get(channel),
		isSendOff: (channel) => off.has(channel),

		/** handle a message from the desk or another device */
		receive(messageAddress, args)
		{
			const state = /^\/Input_Channels\/(\d+)\/Aux_Send\/(\d+)\/send_on$/.exec(messageAddress);
			if(state)
			{
				const channel = Number(state[1]), isOff = args[0] === 0;
				if(mix && Number(state[2]) === mix.channel && channels.includes(channel) && off.has(channel) !== isOff)
				{
					isOff ? off.add(channel) : off.delete(channel);
					onChange(channel);
				}
				return;
			}
			const match = /^\/Input_Channels\/(\d+)\/Aux_Send\/(\d+)\/send_(level|pan)$/.exec(messageAddress);
			const channel = Number(match?.[1]);
			//a finger on the channel wins, letting go asks for the current value
			if(!mix || Number(match?.[2]) !== mix.channel || !parameters().includes(match[3]) ||
				!channels.includes(channel) || held.has(channel) || !Number.isFinite(args[0]))
			{
				return;
			}
			values[match[3]].set(channel, args[0]);
			onChange(channel);
			checkComplete();
		},

		/**
		 * Start moving a channel
		 * @returns {boolean} false when its level is unknown or it is already being moved
		 */
		hold(channel)
		{
			if(!values.level.has(channel) || held.has(channel))
			{
				return false;
			}
			touches++;
			held.set(channel, Object.fromEntries(parameters().map((parameter) =>
				[parameter, { sent: values[parameter].get(channel), sentAt: 0, timer: null, touch: touches }])));
			return true;
		},

		/** change the level of a channel that is being held */
		setLevel(channel, level)
		{
			if(held.has(channel))
			{
				//like on the server: a level above the limit can stay there, but not go up
				set(channel, "level", Math.min(level, Math.max(mix.maxLevel, values.level.get(channel))));
			}
		},

		/** change the panorama of a channel that is being held */
		setPan(channel, pan)
		{
			//a movement that started in mono can't change the panorama
			if(held.get(channel)?.pan && values.pan.has(channel))
			{
				set(channel, "pan", pan);
			}
		},

		/** stop moving a channel, always sends the final values */
		release(channel)
		{
			const hold = held.get(channel);
			if(hold)
			{
				Object.entries(hold).forEach(([parameter, state]) => transmit(channel, parameter, state));
				held.delete(channel);
				parameters().forEach((parameter) => ask(channel, parameter)); //somebody else may have changed it in the meantime
			}
		}
	};
	return model;
}

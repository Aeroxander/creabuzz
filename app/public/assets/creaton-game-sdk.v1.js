/**
 * CreatonGame: the small room bridge for a game loaded inside a Creaton room.
 *
 * The room screen owns the one connection for this person and passes the shared state to the game with
 * postMessage. Nothing here talks to the network. Load this file in your game and call:
 *
 *   if (CreatonGame.inRoom) {
 *     const state = await CreatonGame.connect();
 *     CreatonGame.onState((next) => draw(next.doc, next.players));
 *     CreatonGame.onMessage(({ from, data }) => { ... });
 *     CreatonGame.set("charge", 3);
 *     CreatonGame.send({ jump: true });
 *   }
 *
 * The doc is a shared JSON object; the newest write to a key wins. Messages are not stored and go to the other
 * players in the room, not back to the sender.
 */
(() => {
  const VERSION = 1;
  const SOURCE = "creaton-game";
  const FROM = "creaton-room";
  const inFrame = window.parent && window.parent !== window;
  const inRoom =
    inFrame && new URLSearchParams(window.location.search).has("creatonRoom");
  let state = {
    room: null,
    you: null,
    host: null,
    players: [],
    seq: 0,
    doc: {},
  };
  let connected = false;
  let stateListeners = [];
  let messageListeners = [];
  const waiting = [];

  function snapshot() {
    return {
      room: state.room,
      you: state.you,
      host: state.host,
      players: state.players.slice(),
      seq: state.seq,
      doc: state.doc,
    };
  }

  function post(message) {
    if (!inFrame) return false;
    try {
      window.parent.postMessage(
        Object.assign({ source: SOURCE, protocol: VERSION }, message),
        "*",
      );
      return true;
    } catch (_error) {
      return false;
    }
  }

  function announceReady() {
    if (!inRoom) return;
    post({ type: "ready" });
  }

  window.addEventListener("message", (event) => {
    if (!inFrame || event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.source !== FROM) return;
    if (message.type === "state") {
      state = {
        room: typeof message.room === "string" ? message.room : null,
        you: typeof message.you === "string" ? message.you : null,
        host: typeof message.host === "string" ? message.host : null,
        players: Array.isArray(message.players) ? message.players : [],
        seq: typeof message.seq === "number" ? message.seq : 0,
        doc: message.doc && typeof message.doc === "object" ? message.doc : {},
      };
      connected = true;
      const copy = snapshot();
      for (let i = 0; i < stateListeners.length; i += 1) {
        try {
          stateListeners[i](copy);
        } catch (_error) {
          // A listener that throws must not stop the other listeners.
        }
      }
      while (waiting.length > 0) waiting.shift()(copy);
    } else if (message.type === "msg") {
      const note = { from: message.from || "", data: message.data };
      for (let j = 0; j < messageListeners.length; j += 1) {
        try {
          messageListeners[j](note);
        } catch (_error) {
          // As above.
        }
      }
    }
  });

  function roomObject() {
    return {
      protocol: VERSION,
      get inRoom() {
        return inRoom;
      },
      get connected() {
        return connected;
      },
      get state() {
        return snapshot();
      },
      get you() {
        return state.you;
      },
      get host() {
        return state.host;
      },
      get players() {
        return state.players.slice();
      },
      get doc() {
        return state.doc;
      },
      get seq() {
        return state.seq;
      },
      /** Resolves with the first state. Rejects when the room does not answer. */
      connect: (timeoutMs) => {
        if (connected) return Promise.resolve(snapshot());
        if (!inRoom) {
          return Promise.reject(
            new Error("This game is not open inside a Creaton room."),
          );
        }
        announceReady();
        return new Promise((resolve, reject) => {
          const timer = window.setTimeout(
            () => {
              reject(new Error("The room did not answer."));
            },
            typeof timeoutMs === "number" ? timeoutMs : 4000,
          );
          waiting.push((next) => {
            window.clearTimeout(timer);
            resolve(next);
          });
        });
      },
      /** Subscribe to state. The listener is also called at once with the current state. */
      onState: (listener) => {
        if (typeof listener !== "function") return () => {};
        stateListeners.push(listener);
        if (connected) {
          try {
            listener(snapshot());
          } catch (_error) {
            // Ignore a listener's own failure.
          }
        }
        return () => {
          stateListeners = stateListeners.filter((one) => one !== listener);
        };
      },
      /** Subscribe to messages from the other players. */
      onMessage: (listener) => {
        if (typeof listener !== "function") return () => {};
        messageListeners.push(listener);
        return () => {
          messageListeners = messageListeners.filter((one) => one !== listener);
        };
      },
      /**
       * Change the shared document: set({ charge: 3 }) or set("charge", 3). The optional second argument of the
       * object form is a list of keys to remove.
       */
      set: (keyOrValues, valueOrDeleted) => {
        let values;
        let deleted = [];
        if (typeof keyOrValues === "string") {
          values = {};
          values[keyOrValues] = valueOrDeleted;
        } else if (keyOrValues && typeof keyOrValues === "object") {
          values = keyOrValues;
          if (Array.isArray(valueOrDeleted)) deleted = valueOrDeleted;
        } else {
          return false;
        }
        return post({ type: "set", values: values, delete: deleted });
      },
      /** Remove keys from the shared document. */
      remove: (...keys) => {
        return post({
          type: "set",
          values: {},
          delete: keys.flat().filter((key) => typeof key === "string"),
        });
      },
      /** Send a message to the other players. It is not stored. */
      send: (data) => post({ type: "msg", data: data }),
    };
  }

  window.CreatonGame = roomObject();
  if (inRoom) {
    announceReady();
    // One more after the first scripts have run, in case the first was missed while the game was still loading.
    window.setTimeout(announceReady, 300);
  }
})();

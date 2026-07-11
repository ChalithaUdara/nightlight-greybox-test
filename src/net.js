// WebRTC networking: host-authoritative rooms (GDD §13).
// The signaling WebSocket only carries room codes + SDP/ICE; all game traffic
// (guest inputs up, state snapshots down) flows over DataChannels.
// One ordered reliable channel per guest — right for LAN/localhost greybox;
// revisit unreliable snapshot channels for internet play.

const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

function wsSend(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

// ---------- host side ----------

export function connectHost(signalUrl, cb) {
  // cb: onCode(code), onGuestOpen(gid), onGuestMessage(gid, msg), onGuestClosed(gid), onError(text)
  const ws = new WebSocket(signalUrl);
  const peers = new Map(); // gid -> { pc, dc }

  ws.onopen = () => wsSend(ws, { t: 'create' });
  ws.onerror = () => cb.onError?.('signaling connection failed — is the signal server running?');

  ws.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'created') {
      cb.onCode?.(m.code);
    } else if (m.t === 'guest-joined') {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const dc = pc.createDataChannel('game');
      peers.set(m.gid, { pc, dc });
      dc.onopen = () => cb.onGuestOpen?.(m.gid);
      dc.onmessage = (ev) => cb.onGuestMessage?.(m.gid, JSON.parse(ev.data));
      dc.onclose = () => {
        peers.delete(m.gid);
        cb.onGuestClosed?.(m.gid);
      };
      pc.onicecandidate = (ev) => {
        if (ev.candidate) wsSend(ws, { t: 'signal', gid: m.gid, payload: { ice: ev.candidate } });
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      wsSend(ws, { t: 'signal', gid: m.gid, payload: { sdp: pc.localDescription } });
    } else if (m.t === 'signal' && m.from === 'guest') {
      const peer = peers.get(m.gid);
      if (!peer) return;
      if (m.payload.sdp) await peer.pc.setRemoteDescription(m.payload.sdp);
      else if (m.payload.ice) await peer.pc.addIceCandidate(m.payload.ice).catch(() => {});
    } else if (m.t === 'guest-left') {
      const peer = peers.get(m.gid);
      if (peer) {
        try { peer.pc.close(); } catch { /* gone */ }
        peers.delete(m.gid);
        cb.onGuestClosed?.(m.gid);
      }
    }
  };

  return {
    send(gid, obj) {
      const peer = peers.get(gid);
      if (peer && peer.dc.readyState === 'open') peer.dc.send(JSON.stringify(obj));
    },
    broadcast(obj) {
      const raw = JSON.stringify(obj);
      for (const peer of peers.values()) {
        if (peer.dc.readyState === 'open') peer.dc.send(raw);
      }
    },
    guestCount() {
      let n = 0;
      for (const peer of peers.values()) if (peer.dc.readyState === 'open') n++;
      return n;
    },
  };
}

// ---------- guest side ----------

export function connectGuest(signalUrl, code, cb) {
  // cb: onOpen(), onMessage(msg), onClosed(reason), onError(text)
  const ws = new WebSocket(signalUrl);
  const pc = new RTCPeerConnection(RTC_CONFIG);
  let dc = null;

  ws.onopen = () => wsSend(ws, { t: 'join', code });
  ws.onerror = () => cb.onError?.('signaling connection failed — is the signal server running?');

  pc.ondatachannel = (ev) => {
    dc = ev.channel;
    dc.onopen = () => cb.onOpen?.();
    dc.onmessage = (e) => cb.onMessage?.(JSON.parse(e.data));
    dc.onclose = () => cb.onClosed?.('host closed the connection');
  };
  pc.onicecandidate = (ev) => {
    if (ev.candidate) wsSend(ws, { t: 'signal', payload: { ice: ev.candidate } });
  };

  ws.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'error') cb.onError?.(m.error);
    else if (m.t === 'host-left') cb.onClosed?.('the host left');
    else if (m.t === 'signal' && m.from === 'host') {
      if (m.payload.sdp) {
        await pc.setRemoteDescription(m.payload.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        wsSend(ws, { t: 'signal', payload: { sdp: pc.localDescription } });
      } else if (m.payload.ice) {
        await pc.addIceCandidate(m.payload.ice).catch(() => {});
      }
    }
  };

  return {
    send(obj) {
      if (dc && dc.readyState === 'open') dc.send(JSON.stringify(obj));
    },
  };
}

# Virtual classroom

## Running a lesson

1. Publish a scheduled meeting for an active student. Open it and select “Open classroom”. The shared whiteboard, chat and join button appear. The classroom is available to one teacher–student pair for up to 2 hours and 15 minutes, including setup time.
2. Each participant chooses whether to join with audio and video or without them. The page never requests media access automatically. If access is denied, check the browser permissions or join without devices. During the call, you can turn the microphone and camera off independently. Leave the call before recording or playing a private draft. This safeguard applies across tabs on the same site in the same browser profile. When sharing your screen, be mindful of other open windows and device audio.
3. To share your screen, select a tab or window that contains no private notes. If you need audio, enable it in the system picker. Some browsers and source types do not provide an audio track. The interface shows whether audio is present. Stopping screen sharing restores the previous camera state. If you rejoin, restart screen sharing manually.
4. On the whiteboard, you can draw, add text and undo your own marks. Each participant sees the other's stroke when the person drawing releases the pointer. The teacher can clear the shared whiteboard. The database stores the action history. Chat accepts plain text, up to 2000 characters per message. The teacher can remove either participant's messages. Students can remove their own. A deletion marker remains in the history without the message text.
5. “Leave call” disconnects only you. “Close classroom” ends collaboration and leaves confirmed entries available to read in the lesson. Marking the meeting as completed and debiting the lesson is a separate action in the schedule. After a network failure, select “Reconnect”. If the teacher has provided a fallback HTTPS link in the student profile or meeting, the link appears in the lesson header.

## Why WebRTC

A one-on-one studio has two participants. Video streams between them over WebRTC. Django controls access, and a dedicated WebSocket carries connection offers and ICE candidates. The system does not record video. In direct mode, browsers may learn each other's network addresses. For public deployments, we recommend enforcing relay-only mode. The TURN server forwards encrypted packets and uses bandwidth in both directions.

The choice between a dedicated media server and a peer-to-peer connection took account of the VPS resources and the teacher's role as host. Group lessons or a requirement to stop streams centrally between untrusted clients would warrant reconsidering an SFU such as [LiveKit](https://docs.livekit.io/transport/self-hosting/ports-firewall/). The server cannot guarantee that it can terminate a direct connection between modified clients. When a participant leaves using the standard client, it closes the connection and stops every captured track. TURN itself cannot tell which lesson has ended. The temporary password is valid for up to three hours.

The browsers have fixed roles. The teacher's browser creates a single offer and the student's browser answers. Three tracks are reserved for switching sources — microphone audio, video and shared screen audio. Replacing a track avoids concurrent negotiation. Changing peers creates a new connection. The design draws on the [WebRTC specification](https://www.w3.org/TR/webrtc/#perfect-negotiation-example), [screen capture](https://www.w3.org/TR/screen-capture/#dom-mediadevices-getdisplaymedia) and [WebRTC statistics](https://www.w3.org/TR/webrtc-stats/).

## Enabling TURN on Linux

For development on a single computer, localhost is sufficient without TURN. The camera and microphone require a secure context, browser permissions and Web Locks support. For network access, configure public HTTPS. The Compose service assumes a single IPv4 address. The setup command changes only the local environment file and preserves the MCP tunnel profile.

```sh
./infra/enable-turn.sh
docker compose config -q
docker compose up -d --wait turn
docker compose up -d --wait backend web
docker compose ps
```

Allow inbound traffic on 3478/UDP and 3478/TCP in the hosting provider's network policy. Docker publishes these ports on the host. Do not publish any other ports for the built-in relay. Verify that the hostname in SITE_HOST has a valid A record pointing to this same server without an HTTP proxy. If both protocols are blocked, use the fallback link. For networks that require TURN/TLS on port 443, you can specify a separate external TURN server with a trusted certificate and TURN REST support.

In this configuration both browsers send data through the same container. The only destination address coturn permits is its own address on the dedicated Docker network. Both allocated UDP addresses are inside that network. Externally, the browsers need access only to the listener. The 49160–49200 range stays internal. Do not use this design with multiple TURN servers, a load balancer or a different policy. Bandwidth, the number of allocations and container memory are limited. The service uses the [official image](https://github.com/coturn/coturn/tree/master/docker/coturn) with [coturn restrictions](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf).

For a third-party relay, set RTC_TURN_URLS (comma-separated), RTC_TURN_SECRET (a random string of at least 32 characters) and RTC_RELAY_ONLY=1 only in the private environment. Leave the local turn profile disabled in this case. When rotating the key, restart both services and rejoin the call. If TURN is mandatory, relay failure never enables direct transmission. Do not publish .env or the expanded output of docker compose config.

## Acceptance testing

The automated browser scenario connects two independent sessions using simulated microphones and cameras. It verifies decoded frames, audio packets and the selected network route in both directions, as well as rejoining and device shutdown. A test source replaces the system screen picker. On real devices, separately verify permissions, actual tab audio capture, network switching, background behavior and a continuous two-hour call. Never use students' private materials for testing.

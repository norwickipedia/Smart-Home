import { createSocket } from "node:dgram";

export function magicPacket(mac: string): Buffer {
  const hex = mac.replace(/[^0-9a-f]/gi, "");
  if (hex.length !== 12) throw new Error(`Invalid MAC address: ${mac}`);
  const macBytes = Buffer.from(hex, "hex");
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) macBytes.copy(packet, 6 + i * 6);
  return packet;
}

/** Broadcast a Wake-on-LAN packet. Requires the add-on's host_network so the broadcast reaches the LAN. */
export function sendMagicPacket(mac: string, address = "255.255.255.255"): Promise<void> {
  const packet = magicPacket(mac);
  return new Promise((resolve, reject) => {
    const sock = createSocket("udp4");
    sock.once("error", (e) => {
      sock.close();
      reject(e);
    });
    sock.bind(() => {
      sock.setBroadcast(true);
      sock.send(packet, 9, address, (err) => {
        sock.close();
        err ? reject(err) : resolve();
      });
    });
  });
}

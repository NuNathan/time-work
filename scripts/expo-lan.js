// Runs under Windows Node so the phone can reach Metro inside WSL.
const dgram = require('node:dgram');
const net = require('node:net');
const { networkInterfaces } = require('node:os');

const host = process.argv[2];
const port = Number(process.argv[3]);

// The pipe closes when Expo exits, including when the terminal is closed.
process.stdin.on('end', () => process.exit(0)).resume();

// Ask Windows which adapter has the default route. UDP connect sends no data.
const route = dgram.createSocket('udp4');
route.connect(9, '192.0.2.1', () => {
  const { address } = route.address();
  route.close();
  const adapter = Object.values(networkInterfaces()).flat().find(ip => ip.address === address);
  if (!adapter?.cidr || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)) {
    throw new Error('No private Windows LAN address found');
  }

  const subnet = new net.BlockList();
  subnet.addSubnet(address, Number(adapter.cidr.split('/')[1]));

  // Forward TCP unchanged so HTTP downloads and Fast Refresh both work.
  const server = net.createServer(client => {
    if (!subnet.check(client.remoteAddress)) return client.destroy();
    const metro = net.connect({ host, port });
    const close = () => {
      client.destroy();
      metro.destroy();
    };
    client.on('error', close).on('close', close);
    metro.on('error', close).on('close', close);
    client.pipe(metro).pipe(client);
  });
  server.listen(port, address, () => console.log(address));
});

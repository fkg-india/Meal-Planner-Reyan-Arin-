// scripts/_net.mjs
import dns from "node:dns";
import { setGlobalDispatcher, Agent } from "undici";

// Prefer IPv4 for DNS results (same as NODE_OPTIONS=--dns-result-order=ipv4first)
dns.setDefaultResultOrder?.("ipv4first");

// Force undici (Node's fetch) to use IPv4 sockets and a longer connect timeout
setGlobalDispatcher(
  new Agent({
    connect: {
      family: 4,           // <— IPv4 only
      lookup: dns.lookup,  // use Node's lookup honoring ipv4first
      timeout: 20000,      // 20s connect timeout
    },
    headersTimeout: 30000,  // 30s headers timeout
    bodyTimeout: 60000,     // 60s body timeout
  })
);

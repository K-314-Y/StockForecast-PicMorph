// Redirect only the legacy core requests in the stdio child to this test's server.
import {Server} from 'node:net';

const port=Number(process.env.CREATURE_TEST_CORE_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw Error('An ephemeral synthetic core port is required');
}
const fetchLocal=globalThis.fetch;
globalThis.fetch=(resource,options)=>{
  const url=new URL(resource);
  if (url.origin !== 'http://127.0.0.1:8765') {
    throw Error('Unexpected stdio upstream: '+url.origin);
  }
  // Block redirects so this child can only talk to the synthetic core.
  url.port=String(port);
  return fetchLocal(url,{...options,redirect:'error'});
};

Server.prototype.listen=()=>{
  throw Error('The stdio bridge must not open a listener');
};

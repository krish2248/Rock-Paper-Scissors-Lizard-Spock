import { createRpslsServer } from './server.js';

const port = Number(process.env.PORT) || 4000;
createRpslsServer().http.listen(port, () => console.log(`RPSLS server listening on :${port}`));

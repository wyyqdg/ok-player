'use strict';

process.env.PANEL_HOST = '127.0.0.1';
process.env.PANEL_PORT = '8002';
require('./scripts/server.cjs');

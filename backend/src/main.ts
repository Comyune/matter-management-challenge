import { startServer } from './app';
import { config } from './utils/config';

startServer({
  port: config.PORT,
  nodeEnv: config.NODE_ENV,
});
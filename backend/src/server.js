import { config } from './config.js';
import { createApp } from './app.js';

config.jwtSecret(); // gagal cepat bila JWT_SECRET belum diisi
createApp().listen(config.port, () => console.log(`API berjalan di http://localhost:${config.port}`));

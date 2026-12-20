const { launch } = require('./src/runtime');
const levels = require('./assets/levels');
const reviewedLevels = require('./assets/reviewed-levels');

launch(wx, [...levels, ...reviewedLevels]);

// Enable production JS minification/compression while keeping the existing
// development signing certificate so installed Buddy packages upgrade smoothly.
module.exports = {
  postHook(config) {
    config.mode = 'production';
    const minimizers = config.optimization && config.optimization.minimizer;
    if (Array.isArray(minimizers) && minimizers[0] && typeof minimizers[0].constructor === 'function') {
      const Minimizer = minimizers[0].constructor;
      config.optimization.minimizer = [
        new Minimizer({
          minimizerOptions: {
            module: true,
            compress: { drop_console: true },
          },
        }),
      ];
    }
  },
};

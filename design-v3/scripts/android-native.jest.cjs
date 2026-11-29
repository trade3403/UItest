module.exports = {
  globalTeardown: '@dcloudio/uni-automator/dist/teardown.js',
  testEnvironment: '@dcloudio/uni-automator/dist/environment.js',
  testEnvironmentOptions: {
    compile: true,
    'app-plus': { android: { executablePath: process.env.GC_ANDROID_BASE } }
  },
  testTimeout: 180000,
  testMatch: ['<rootDir>/globalchat-native.test.cjs']
}

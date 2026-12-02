if (window.parent !== window) {
  import('@ugreen-nas/core/cloudWindow').then(({default: cloudWindow}) => {
    // In 1.7.42 the singleton attaches a reporter during construction.
    // Gameplay needs the window bridge, not its keyboard/mouse activity reports.
    cloudWindow.userActionReporter?.destroy();
    cloudWindow.version = '1.7.42';
    return cloudWindow.ready();
  }).catch(error => {
    console.warn('UGOS window integration unavailable', error);
  });
}

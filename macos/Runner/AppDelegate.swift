import Cocoa
import FlutterMacOS

@main
class AppDelegate: FlutterAppDelegate {
  override func applicationWillFinishLaunching(_ notification: Notification) {
    // A helper closing its pipe should fail the write, not terminate the reader.
    signal(SIGPIPE, SIG_IGN)
    super.applicationWillFinishLaunching(notification)
  }


// Add this method to handle Universal Links (e.g. from WhatsApp)
  override func application(_ application: NSApplication,
                            continue userActivity: NSUserActivity,
                            restorationHandler: @escaping ([NSUserActivityRestoring]) -> Void) -> Bool {
      
      // 1. Check if this is a web browsing activity (HTTPS link)
      if userActivity.activityType == NSUserActivityTypeBrowsingWeb,
          let incomingURL = userActivity.webpageURL {
          
          guard ["tipitakapalireader.org", "tpr.pali.tools"].contains(incomingURL.host ?? ""),
                let action = incomingURL.pathComponents.dropFirst().first,
                ["open", "read"].contains(action) else { return false }
          var components = URLComponents(url: incomingURL, resolvingAgainstBaseURL: true)
          components?.scheme = "tpr.pali.tools"
          components?.host = action
          components?.path = String(incomingURL.path.dropFirst(action.count + 1))
          if let customSchemeURL = components?.url {
              // 3. Re-open the URL using the custom scheme
              NSWorkspace.shared.open(customSchemeURL)
              return true
          }
      }
      
      return super.application(application, continue: userActivity, restorationHandler: restorationHandler)
  }
  
  override func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  override func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
    return true
  }
}

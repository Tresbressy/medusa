"""Keep Medusa's existing Back handling for apps that target Android 16."""

import sys
from xml.etree import ElementTree


android = "http://schemas.android.com/apk/res/android"
ElementTree.register_namespace("android", android)
manifest = ElementTree.parse(sys.argv[1])
application = manifest.getroot().find("application")
if application is None:
    sys.exit("cargo-apk did not generate an application manifest")

# NativeActivity forwards the legacy Back key to Rust. cargo-apk cannot set this attribute.
application.set(f"{{{android}}}enableOnBackInvokedCallback", "false")
manifest.write(sys.argv[1], encoding="utf-8", xml_declaration=True)

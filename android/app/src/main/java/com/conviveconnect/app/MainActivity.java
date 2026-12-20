package com.conviveconnect.app;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private MobileLab lab;

    @Override public void onResume() {
        super.onResume();
        if (getBridge() == null || (getApplicationInfo().flags &
                android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) == 0) return;
        if (lab == null) lab = new MobileLab(this, getBridge().getWebView());
        lab.start();
    }

    @Override public void onPause() {
        if (lab != null) lab.stop();
        super.onPause();
    }
}

package com.venx.music;

import android.app.Application;

import java.io.File;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * If anything throws where Android can see it, write it to a file first and
 * let the process die as usual. The next launch can show exactly what happened
 * instead of "Venx closed because this app has a bug".
 */
public class VenxApp extends Application {

    public static final String CRASH_FILE = "venx-crash.log";

    @Override
    public void onCreate() {
        super.onCreate();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            try {
                StringWriter sw = new StringWriter();
                error.printStackTrace(new PrintWriter(sw));
                String stamp = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date());
                String body = stamp + "  thread=" + thread.getName() + "\n" + sw;
                File f = new File(getFilesDir(), CRASH_FILE);
                java.io.FileOutputStream out = new java.io.FileOutputStream(f, false);
                out.write(body.getBytes());
                out.close();
            } catch (Throwable ignored) {
            }
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }
}

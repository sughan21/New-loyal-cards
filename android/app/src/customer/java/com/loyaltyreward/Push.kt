package com.loyaltyreward

import android.content.Context

/** Order notifications exist only in the owner app. */
object Push {
    fun refresh(context: Context) {}
    fun token(context: Context): String = ""
}

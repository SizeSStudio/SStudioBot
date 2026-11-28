// Body input on Android (§读5.2, §触6.9 P6; docs/tech/07 「身体」).
//   pickDocument: the system picker (ACTION_OPEN_DOCUMENT) for a PDF, photo or screenshot; no storage permission.
//   readChunk: base64 of a byte range of that content URI, so a 32 MiB file never sits in JS whole.
//   Health Connect: availability, the read permission for daily aggregates, and per-day aggregates. JS calls these only
//   after the hub says sync is on (src/w5/healthSync.ts); while it is off nothing here runs.
// 待测（手机）：picker on Android 14/15, large PDF chunking, Health Connect permission flow and aggregates.
package app.sbot.bodyinput

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.time.TimeRangeFilter
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.time.LocalDate
import java.time.Period

private const val PICK = 7311
private const val HC_PERM = 7312
private const val MAX_CHUNK = 524_286

private val READS = setOf(
  HealthPermission.getReadPermission(StepsRecord::class),
  HealthPermission.getReadPermission(SleepSessionRecord::class),
  HealthPermission.getReadPermission(HeartRateRecord::class),
  HealthPermission.getReadPermission(RestingHeartRateRecord::class),
)

class BodyInputModule : Module() {
  private val context get() = appContext.reactContext ?: throw IllegalStateException("no react context")
  private var pickPromise: Promise? = null
  private var permPromise: Promise? = null

  private fun hcClient(): HealthConnectClient? =
    if (HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE) HealthConnectClient.getOrCreate(context) else null

  override fun definition() = ModuleDefinition {
    Name("BodyInput")

    AsyncFunction("pickDocument") { promise: Promise ->
      val activity = appContext.currentActivity ?: return@AsyncFunction promise.reject("E_NO_ACTIVITY", "no activity", null)
      pickPromise?.resolve(null)
      pickPromise = promise
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "*/*"
        putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"))
      }
      activity.startActivityForResult(intent, PICK)
    }

    AsyncFunction("readChunk") { uri: String, offset: Double, len: Double ->
      val n = minOf(len.toInt(), MAX_CHUNK)
      val buf = ByteArray(n)
      var got = 0
      context.contentResolver.openInputStream(Uri.parse(uri))!!.use { input ->
        var skip = offset.toLong()
        while (skip > 0) { val s = input.skip(skip); if (s <= 0) break; skip -= s }
        while (got < n) { val r = input.read(buf, got, n - got); if (r < 0) break; got += r }
      }
      Base64.encodeToString(buf, 0, got, Base64.NO_WRAP)
    }

    AsyncFunction("hcAvailable") { -> hcClient() != null }

    AsyncFunction("hcPermission") Coroutine { ->
      val client = hcClient() ?: return@Coroutine false
      client.permissionController.getGrantedPermissions().containsAll(READS)
    }

    AsyncFunction("hcRequestPermission") { promise: Promise ->
      val activity = appContext.currentActivity ?: return@AsyncFunction promise.reject("E_NO_ACTIVITY", "no activity", null)
      permPromise?.resolve(false)
      permPromise = promise
      val intent = PermissionController.createRequestPermissionResultContract().createIntent(activity, READS)
      activity.startActivityForResult(intent, HC_PERM)
    }

    // one row per local date in [from, to]: steps, sleep minutes, resting / average heart rate. Aggregates only.
    AsyncFunction("hcReadDays") Coroutine { from: String, to: String ->
      val client = hcClient() ?: return@Coroutine emptyList<Map<String, Any>>()
      val start = LocalDate.parse(from).atStartOfDay()
      val end = LocalDate.parse(to).plusDays(1).atStartOfDay()
      val rows = client.aggregateGroupByPeriod(
        AggregateGroupByPeriodRequest(
          metrics = setOf(StepsRecord.COUNT_TOTAL, SleepSessionRecord.SLEEP_DURATION_TOTAL, RestingHeartRateRecord.BPM_AVG, HeartRateRecord.BPM_AVG),
          timeRangeFilter = TimeRangeFilter.between(start, end),
          timeRangeSlicer = Period.ofDays(1),
        ),
      )
      rows.map { r ->
        val m = mutableMapOf<String, Double>()
        r.result[StepsRecord.COUNT_TOTAL]?.let { m["steps"] = it.toDouble() }
        r.result[SleepSessionRecord.SLEEP_DURATION_TOTAL]?.let { m["sleep_min"] = it.toMinutes().toDouble() }
        r.result[RestingHeartRateRecord.BPM_AVG]?.let { m["hr_rest"] = it.toDouble() }
        r.result[HeartRateRecord.BPM_AVG]?.let { m["hr_avg"] = it.toDouble() }
        mapOf("date" to r.startTime.toLocalDate().toString(), "metrics" to m)
      }
    }

    OnActivityResult { _, payload ->
      when (payload.requestCode) {
        PICK -> {
          val p = pickPromise ?: return@OnActivityResult
          pickPromise = null
          val uri = payload.data?.data
          if (payload.resultCode != Activity.RESULT_OK || uri == null) return@OnActivityResult p.resolve(null)
          var name = "report"
          var size = -1L
          context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
              c.getString(0)?.let { name = it }
              if (!c.isNull(1)) size = c.getLong(1)
            }
          }
          val mime = context.contentResolver.getType(uri) ?: "application/octet-stream"
          p.resolve(mapOf("uri" to uri.toString(), "name" to name, "mime" to mime, "size" to size.toDouble()))
        }
        HC_PERM -> {
          val p = permPromise ?: return@OnActivityResult
          permPromise = null
          val granted = PermissionController.createRequestPermissionResultContract().parseResult(payload.resultCode, payload.data)
          p.resolve(granted.containsAll(READS))
        }
      }
    }
  }
}

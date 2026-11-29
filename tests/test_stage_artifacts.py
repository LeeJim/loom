import sqlite3
import unittest

import telemetry


class StageArtifactsTests(unittest.TestCase):
    def test_existing_database_associates_new_artifacts_with_each_stage_attempt(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE workflow_artifacts (
                id INTEGER PRIMARY KEY, execution_id INTEGER, stage TEXT, direction TEXT,
                payload TEXT, recorded_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO workflow_artifacts(execution_id,stage,direction,payload) VALUES(99,'Planning','output','{}');
        """)
        telemetry.initialize(db)
        execution = telemetry.start(db, 15, "issue")
        with telemetry.capture(db, execution):
            telemetry.mark(db, execution, "Validation")
            telemetry.record("Validation", "output", result="failed")
            telemetry.mark(db, execution, "Repair")
            telemetry.mark(db, execution, "Validation")
            telemetry.record("Validation", "output", result="passed")
        rows = db.execute("SELECT stage_event_id FROM workflow_artifacts ORDER BY id").fetchall()
        self.assertEqual(rows, [(None,), (1,), (3,)])

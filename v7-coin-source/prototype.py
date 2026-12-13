import sqlite3
from contextlib import contextmanager

class Room:
    def __init__(self,path):
        self.path=path
        with self.tx() as c:
            c.execute('CREATE TABLE IF NOT EXISTS wallet (id INTEGER PRIMARY KEY CHECK(id=1), balance INTEGER NOT NULL CHECK(balance>=0))')
            c.execute('INSERT OR IGNORE INTO wallet VALUES(1,0)')
            c.execute("CREATE TABLE IF NOT EXISTS intervals (id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('pending','settled')), profit INTEGER, reward INTEGER NOT NULL)")
            c.execute('CREATE TABLE IF NOT EXISTS owned (id TEXT PRIMARY KEY)')
    @contextmanager
    def tx(self):
        c=sqlite3.connect(self.path,timeout=10,isolation_level=None)
        try:
            c.execute('BEGIN IMMEDIATE'); yield c; c.commit()
        except BaseException:
            c.rollback(); raise
        finally: c.close()
    def settle(self,interval,profit,*,business=True,fail=False):
        if not business: return 0
        with self.tx() as c:
            old=c.execute('SELECT status,profit FROM intervals WHERE id=?',(interval,)).fetchone()
            if old and old[0]=='settled':
                if profit is not None and profit!=old[1]: raise ValueError('conflicting finalized result')
                return 0
            if profit is None:
                c.execute("INSERT OR IGNORE INTO intervals VALUES(?,'pending',NULL,0)",(interval,)); return 0
            reward=4 if profit>0 else 2
            c.execute("INSERT INTO intervals VALUES(?,'settled',?,?) ON CONFLICT(id) DO UPDATE SET status='settled',profit=excluded.profit,reward=excluded.reward",(interval,profit,reward))
            if fail: raise RuntimeError('injected failure')
            c.execute('UPDATE wallet SET balance=balance+? WHERE id=1',(reward,)); return reward
    def buy(self):
        with self.tx() as c:
            if c.execute("SELECT 1 FROM owned WHERE id='sofa_001'").fetchone(): return False
            if c.execute('UPDATE wallet SET balance=balance-10 WHERE id=1 AND balance>=10').rowcount!=1: return False
            c.execute("INSERT INTO owned VALUES('sofa_001')"); return True
    def snapshot(self):
        with self.tx() as c:
            balance=c.execute('SELECT balance FROM wallet').fetchone()[0]
            pending=[r[0] for r in c.execute("SELECT id FROM intervals WHERE status='pending' ORDER BY id")]
            settled=c.execute("SELECT COUNT(*) FROM intervals WHERE status='settled'").fetchone()[0]
            owned=bool(c.execute("SELECT 1 FROM owned WHERE id='sofa_001'").fetchone())
            return dict(furniture_coin_balance=balance,settled_intervals=settled,pending_intervals=pending,furniture_id='sofa_001',purchase_state='owned' if owned else 'available' if balance>=10 else 'insufficient_funds')

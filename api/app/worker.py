import os
from redis import Redis
from rq import SimpleWorker
from .db import start

if __name__ == "__main__":
    start()
    SimpleWorker(["salon"], connection=Redis.from_url(os.environ["REDIS_URL"])).work()

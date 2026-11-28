import unittest
from copy import deepcopy
from inbox import summarize

def m(room, timestamp, direction="in", read=False):
    return dict(room=room, timestamp=timestamp, direction=direction, read=read)

class InboxTests(unittest.TestCase):
    def test_empty(self):
        self.assertEqual(summarize([]), [])
    def test_count_only_unread_incoming(self):
        self.assertEqual(summarize([m("a",1),m("a",2,"out"),m("a",3,read=True)]),[dict(room="a",unread=1,latest=3)])
    def test_latest_and_order(self):
        self.assertEqual(summarize([m("z",9),m("a",9),m("z",1),m("b",3)]),[dict(room="a",unread=1,latest=9),dict(room="z",unread=2,latest=9),dict(room="b",unread=1,latest=3)])
    def test_validation(self):
        for bad in [m("a",-1),m("a",1,"unknown")]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                summarize([bad])
    def test_no_mutation(self):
        data=[m("b",2),m("a",1)]
        original=deepcopy(data)
        summarize(data)
        self.assertEqual(data,original)
if __name__ == "__main__":
    unittest.main()

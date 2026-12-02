import unittest

from scripts.ai.data.reviewed_sources import preview


class ReviewedSourcesTest(unittest.TestCase):
    def entry(self, **updates):
        return {**{'source_url':'https://example.com/tutorial', 'source_sha256':'a'*64,
                   'reviewed_at':'2026-12-01T10:00:00+08:00', 'license':'CC BY 4.0',
                   'permission_ref':'fixture-license', 'title':'Synthetic source',
                   'summary':'Synthetic notes on TCP.', 'rag_allowed':True}, **updates}

    def test_duplicates_keep_provenance_without_training_approval(self):
        result = preview([self.entry(), self.entry(source_url='https://example.org/other',
                                                  summary='synthetic   notes on TCP.', training_approved=True)])
        self.assertEqual(len(result['documents']), 1)
        self.assertEqual(len(result['documents'][0]['sources']), 2)
        self.assertFalse(result['training_approved'])

    def test_unlicensed_contact_and_private_links_are_rejected(self):
        for update in ({'rag_allowed':False}, {'summary':'Email fixture@example.com'},
                       {'source_url':'https://127.0.0.1/doc'}, {'source_url':'https://service.internal/guide'},
                       {'source_url':'https://example.org/doc?token=fixture-only'}):
            with self.subTest(field=next(iter(update))), self.assertRaises(ValueError):
                preview([self.entry(**update)])


if __name__ == '__main__':
    unittest.main()
